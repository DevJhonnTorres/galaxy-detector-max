-- Base Pay (USDC sobre la red Base) como segundo metodo de pago.
-- Ejecutar una vez en Supabase -> SQL Editor sobre un proyecto que ya tenga schema.sql.

-- El identificador de pago deja de ser exclusivo de Mercado Pago: para Base Pay
-- guarda el hash de la transaccion onchain.
alter table orders rename column mp_payment_id to payment_id;

alter table orders
  add column if not exists payment_method text not null default 'mercadopago'
  check (payment_method in ('mercadopago', 'basepay'));

-- Monto en USDC cotizado al crear el pedido. Se congela aqui, del lado del servidor,
-- para que la verificacion posterior compare contra un numero fijo y el cliente pague
-- exactamente lo que se le mostro, aunque la tasa cambie entre tanto.
alter table orders add column if not exists usdc_amount numeric(18, 6);

-- Un mismo hash de transaccion no puede pagar dos pedidos distintos: sin esto,
-- reenviar el mismo pago contra otro pedido lo marcaria pagado gratis.
create unique index if not exists orders_payment_id_key
  on orders (payment_id) where payment_id is not null;

-- Misma logica que antes; solo cambia el nombre de la columna.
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
      raise exception 'stock insuficiente para el producto %', v_item->>'productId';
    end if;
  end loop;

  update public.orders
     set status = 'paid', payment_id = p_payment_id, updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('outcome', 'paid', 'order', to_jsonb(v_order));
end $$;

revoke execute on function confirm_order_payment(uuid, text, text) from public, anon, authenticated;
grant  execute on function confirm_order_payment(uuid, text, text) to service_role;
