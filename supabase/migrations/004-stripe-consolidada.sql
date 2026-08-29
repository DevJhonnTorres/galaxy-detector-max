-- Migracion unica: del esquema original (schema.sql) al de Stripe.
--
-- Sustituye a 002-base-pay.sql y 003-stripe.sql, que quedaron obsoletas: encadenaban
-- un paso por Base Pay que ya no existe. Esta va directo al estado final.
--
-- Es idempotente: se puede ejecutar sobre una base original, sobre una que ya tenga
-- parte de los cambios, o dos veces seguidas, sin romperse.

-- ---------- Identificador del pago ----------
-- Deja de ser especifico de Mercado Pago.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_name = 'orders' and column_name = 'mp_payment_id') then
    alter table orders rename column mp_payment_id to payment_id;
  end if;

  if exists (select 1 from information_schema.columns
             where table_name = 'orders' and column_name = 'mp_preference_id') then
    alter table orders rename column mp_preference_id to checkout_session_id;
  end if;
end $$;

alter table orders add column if not exists payment_id          text;
alter table orders add column if not exists checkout_session_id text;

-- ---------- Metodo de pago ----------
-- Conserva los valores historicos: reescribir el metodo de un pedido viejo seria
-- falsear como se cobro en realidad.
alter table orders add column if not exists payment_method text not null default 'stripe';

alter table orders drop constraint if exists orders_payment_method_check;
alter table orders
  add constraint orders_payment_method_check
  check (payment_method in ('stripe', 'mercadopago', 'basepay'));

alter table orders alter column payment_method set default 'stripe';

-- ---------- Restos de Base Pay ----------
alter table orders drop column if exists usdc_amount;

-- ---------- Un pago no puede saldar dos pedidos ----------
-- Sin esto, reenviar el mismo identificador de pago contra otro pedido lo marcaria
-- pagado gratis. Es tambien lo que hace inofensivo que el webhook y la confirmacion
-- al volver del checkout coincidan.
create unique index if not exists orders_payment_id_key
  on orders (payment_id) where payment_id is not null;

-- ---------- Confirmacion de pago (atomica e idempotente) ----------
-- Misma logica de siempre; solo cambia el nombre de la columna del identificador.
create or replace function confirm_order_payment(
  p_order_id   uuid,
  p_payment_id text,
  p_status     text
) returns jsonb
language plpgsql security definer
set search_path = '' as $$
declare
  v_order   public.orders%rowtype;
  v_item    jsonb;
  v_updated integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Solo `paid` es terminal: un pago rechazado puede reintentarse y llegar despues
  -- como aprobado.
  if v_order.status = 'paid' then
    return jsonb_build_object('outcome', 'already_paid');
  end if;

  if p_status <> 'approved' then
    update public.orders
       set status = p_status, payment_id = p_payment_id, updated_at = now()
     where id = p_order_id;
    return jsonb_build_object('outcome', 'not_approved');
  end if;

  for v_item in select * from jsonb_array_elements(v_order.items) loop
    update public.products
       set stock = stock - (v_item->>'qty')::int, updated_at = now()
     where id = (v_item->>'productId')::uuid
       and stock >= (v_item->>'qty')::int;

    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      -- Revierte toda la transaccion, incluidos los descuentos ya aplicados.
      raise exception 'stock insuficiente para el producto %', v_item->>'productId';
    end if;
  end loop;

  update public.orders
     set status = 'paid', payment_id = p_payment_id, updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('outcome', 'paid', 'order', to_jsonb(v_order));
end $$;

-- PostgREST expone toda funcion al rol `anon`, y la anon key viaja en el navegador.
-- Sin este revoke, cualquiera podria marcar un pedido como pagado sin pagar.
revoke execute on function confirm_order_payment(uuid, text, text) from public, anon, authenticated;
grant  execute on function confirm_order_payment(uuid, text, text) to service_role;
