# Diseño: Migración de Firebase a Supabase

Fecha: 2026-08-28
Estado: aprobado por el usuario.
Reemplaza la capa de datos/auth definida en `2026-08-27-ecommerce-mercadopago-design.md`; todo lo demás
de ese spec (flujo de compra, Mercado Pago, Resend, envío gratis, COP/Colombia) sigue vigente.

## 1. Objetivo y motivación

El usuario ya administra proyectos en Supabase y quiere la tienda en el mismo ecosistema.
La migración reemplaza Firestore por Postgres y Firebase Auth por Supabase Auth, manteniendo
intacta toda la lógica de negocio ya construida, revisada y testeada.

## 2. Decisiones tomadas

- **Proyecto Supabase nuevo**, dedicado a la tienda (capa gratuita), para aislar tablas y usuarios
  de los otros proyectos del usuario.
- **Cliente `@supabase/supabase-js` en ambos lados** (enfoque A de los tres evaluados): el navegador
  usa la *anon key* + RLS, las funciones de Vercel usan la *service_role key*. Es el análogo directo
  de la arquitectura Firebase existente, por lo que la estructura ya revisada se conserva.
- **IDs `uuid`**, no `bigserial`. Crítico: `/api/order-status?id=...` no tiene autenticación porque el
  ID del pedido funciona como token no adivinable (propiedad heredada de los IDs aleatorios de
  Firestore). Con IDs secuenciales cualquiera enumeraría todos los pedidos.
- **Sobreventa corregida de raíz**: el descuento de stock usa `UPDATE ... WHERE stock >= cantidad`
  más una restricción `CHECK (stock >= 0)`, en lugar del parche `stockShortfall` que Firestore obligó.
- **`orders.items` como `jsonb`**, no una tabla `order_items` relacional: el diseño trata los ítems
  como una instantánea inmutable del momento de compra y nunca consulta a través de ellos. Una tabla
  relacional agregaría joins sin ningún beneficio (YAGNI).

## 3. Esquema de base de datos

```sql
create table products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  description text not null default '',
  price       integer not null check (price > 0),   -- COP, entero
  images      jsonb not null default '[]'::jsonb,
  stock       integer not null default 0 check (stock >= 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table orders (
  id                uuid primary key default gen_random_uuid(),
  items             jsonb not null,          -- [{productId, name, price, qty}]
  customer          jsonb not null,          -- {nombre, telefono, correo}
  shipping          jsonb not null,          -- {direccion, ciudad, departamento, codigoPostal, pais}
  total             integer not null,
  status            text not null default 'pending'
                    check (status in ('pending','paid','rejected','cancelled','failed')),
  mp_preference_id  text,
  mp_payment_id     text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index orders_created_at_idx on orders (created_at desc);
```

El campo `stockShortfall` desaparece: con la restricción `CHECK` y el `WHERE stock >= qty` la
sobreventa es imposible, así que no hay nada que señalizar.

## 4. Seguridad (RLS)

Reemplaza `firestore.rules`. Sustituye también el chequeo por UID literal que aquel archivo requería.

La identidad del admin vive en una tabla `admins` (una fila, insertada a mano una vez con el `id` del
usuario creado en Supabase Auth). Es más simple y robusto que un `current_setting` de sesión, y evita
incrustar un correo literal en las políticas.

```sql
create table admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table admins enable row level security;   -- sin políticas: nadie la lee vía anon key

create or replace function is_admin() returns boolean
language sql security definer stable as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;

alter table products enable row level security;
alter table orders   enable row level security;

-- Catálogo público de solo lectura (solo productos activos)
create policy "productos activos visibles para todos"
  on products for select using (active = true);

-- Solo el admin escribe productos y lee pedidos
create policy "admin gestiona productos"
  on products for all to authenticated
  using (is_admin()) with check (is_admin());

create policy "admin lee pedidos"
  on orders for select to authenticated using (is_admin());
```

Nota: la política pública de `select` sobre `products` filtra por `active = true`, así que el panel
admin —que debe ver también los inactivos— depende de la política `admin gestiona productos` (`for all`
cubre `select`). Las políticas de Postgres son permisivas y se combinan con `OR`, de modo que el admin
ve todo y el público solo lo activo.

Nadie —ni siquiera un usuario autenticado— puede escribir en `orders` mediante RLS: los pedidos solo
se crean y modifican con la *service_role key* desde las funciones de Vercel, que salta RLS por diseño.

Igual que en el diseño Firebase, hay que **desactivar el registro público** en Supabase
(Authentication → Providers → Email → deshabilitar "Enable sign ups") para que nadie más pueda crear
una cuenta autenticada.

## 5. Confirmación de pago atómica (función RPC)

El webhook ya no necesita orquestar una transacción desde el cliente: toda la operación vive en una
función de Postgres, atómica por definición y trivialmente idempotente.

```sql
create or replace function confirm_order_payment(
  p_order_id    uuid,
  p_payment_id  text,
  p_status      text
) returns jsonb
language plpgsql security definer as $$
declare
  v_order   orders%rowtype;
  v_item    jsonb;
  v_updated integer;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found                       then return jsonb_build_object('outcome','not_found');   end if;
  if v_order.status = 'paid'         then return jsonb_build_object('outcome','already_paid'); end if;

  if p_status <> 'approved' then
    update orders set status = p_status, mp_payment_id = p_payment_id, updated_at = now()
      where id = p_order_id;
    return jsonb_build_object('outcome','not_approved');
  end if;

  for v_item in select * from jsonb_array_elements(v_order.items) loop
    update products
       set stock = stock - (v_item->>'qty')::int, updated_at = now()
     where id = (v_item->>'productId')::uuid
       and stock >= (v_item->>'qty')::int;
    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      raise exception 'stock insuficiente para el producto %', v_item->>'productId';
    end if;
  end loop;

  update orders set status = 'paid', mp_payment_id = p_payment_id, updated_at = now()
    where id = p_order_id;

  return jsonb_build_object('outcome','paid', 'order', to_jsonb(v_order));
end $$;
```

`for update` bloquea la fila del pedido, cerrando la ventana de reintentos concurrentes del webhook.
El `raise exception` revierte toda la transacción, incluidos los descuentos parciales de stock.

Contrato de retorno que consume `/api/mp-webhook`: `outcome` ∈ `not_found | already_paid |
not_approved | paid`; solo `paid` dispara el correo de notificación.

## 6. Cambios por archivo

**Se eliminan:** `api/_lib/firebaseAdmin.js`, `src/firebase-client.js`, `src/firebase-config.js`,
`src/firebase-config.example.js`, `firebase.json`, `firestore.rules`, `tests/firebaseAdmin.test.js`,
y la dependencia `firebase-admin`.

**Se crean:** `api/_lib/supabaseAdmin.js`, `src/supabase-client.js`, `src/supabase-config.js` (+
`.example.js`), `supabase/schema.sql` (tablas + RLS + función RPC), `tests/supabaseAdmin.test.js`.

**Se reescribe la capa de datos de:** `api/create-order.js`, `api/mp-webhook.js`, `api/order-status.js`,
`src/catalog.js`, `src/adminAuth.js`, `src/adminProducts.js`, `src/adminOrders.js`, `tienda/index.html`,
y los tests correspondientes.

**No cambian** (y sus tests tampoco): `api/_lib/orderPricing.js`, `api/_lib/mercadopago.js`,
`api/_lib/resend.js`, `api/_lib/escapeHtml.js`, `src/cart.js`, `src/cartPage.js`, `src/checkout.js`,
`src/orderConfirmation.js`, `src/escapeHtml.js`, y todas las funciones puras de renderizado y
validación. Ese es el dividendo de la separación entre lógica pura y capa de E/S.

**Nota:** el navegador importa el SDK desde `https://esm.sh/@supabase/supabase-js@2`, análogo a como
hoy importa Firebase desde el CDN de gstatic (el proyecto no usa bundler).

## 7. Variables de entorno

| Variable | Dónde | Cambio |
|---|---|---|
| `SUPABASE_URL` | Vercel | nueva |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel | nueva (secreta) |
| `FIREBASE_SERVICE_ACCOUNT` | Vercel | **se elimina** |
| `MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL` | Vercel | sin cambios |

La URL y la *anon key* del navegador viven en `src/supabase-config.js`, versionado en el repo (no son
secretas: la seguridad la dan las políticas RLS, exactamente igual que la config web de Firebase).

## 8. Fuera de alcance

- Migrar datos existentes: no hay datos en producción (el proyecto Firebase nunca llegó a crearse).
- Supabase Storage para imágenes de producto: se sigue usando una URL externa, como hoy.
- Realtime, Edge Functions, y cualquier otra capacidad de Supabase que el diseño actual no necesita.
