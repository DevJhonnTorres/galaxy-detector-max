-- Galaxy Detector Max — esquema completo.
-- Ejecutar una vez en Supabase → SQL Editor sobre un proyecto nuevo y vacio.

-- ---------- Tablas ----------

create table products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  description text not null default '',
  price       integer not null check (price > 0),
  images      jsonb not null default '[]'::jsonb,
  stock       integer not null default 0 check (stock >= 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table orders (
  id               uuid primary key default gen_random_uuid(),
  items            jsonb not null,
  customer         jsonb not null,
  shipping         jsonb not null,
  total            integer not null,
  status           text not null default 'pending'
                   check (status in ('pending','paid','rejected','cancelled','failed')),
  payment_method   text not null default 'mercadopago'
                   check (payment_method in ('mercadopago','basepay')),
  mp_preference_id text,
  payment_id       text,
  -- Monto en USDC cotizado al crear un pedido de Base Pay. Se congela del lado del
  -- servidor para que la verificacion compare contra un numero fijo y el cliente
  -- pague lo que se le mostro, aunque la tasa cambie entre tanto.
  usdc_amount      numeric(18,6),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index orders_created_at_idx on orders (created_at desc);

-- Un mismo identificador de pago no puede saldar dos pedidos distintos: sin esto,
-- reenviar el hash de una transaccion contra otro pedido lo marcaria pagado gratis.
create unique index orders_payment_id_key
  on orders (payment_id) where payment_id is not null;

-- ---------- Identidad del admin ----------

create table admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table admins enable row level security;  -- sin politicas: nadie la lee con la anon key

create or replace function is_admin() returns boolean
language sql security definer stable
set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- RLS ----------

alter table products enable row level security;
alter table orders   enable row level security;

create policy "productos activos visibles para todos"
  on products for select using (active = true);

create policy "admin gestiona productos"
  on products for all to authenticated
  using (is_admin()) with check (is_admin());

create policy "admin lee pedidos"
  on orders for select to authenticated using (is_admin());

-- Nadie escribe `orders` via RLS: solo la service_role key desde /api/*.

-- ---------- Confirmacion de pago (atomica) ----------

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

  -- Solo `paid` es terminal: un pago rechazado puede reintentarse contra la misma
  -- preferencia y llegar despues como aprobado.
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
