# Migración de Firebase a Supabase — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar Firestore por Postgres (Supabase) y Firebase Auth por Supabase Auth en el ecommerce Galaxy Detector Max, sin tocar la lógica de negocio ya construida y testeada.

**Architecture:** El esquema, las políticas RLS y una función RPC atómica viven en `supabase/schema.sql`. El navegador usa `@supabase/supabase-js` (desde esm.sh) con la *anon key* + RLS; las funciones serverless de Vercel usan la misma librería con la *service_role key*, que salta RLS. La confirmación de pago —antes una transacción de Firestore orquestada desde Node— pasa a ser una única llamada RPC a una función de Postgres, atómica e idempotente por construcción.

**Tech Stack:** Postgres 15 (Supabase), `@supabase/supabase-js` v2, Node.js 20 ESM en Vercel Functions, HTML/CSS/JS vanilla sin bundler, `vitest`.

**Spec:** `docs/superpowers/specs/2026-08-28-migracion-supabase-design.md`

## Global Constraints

- **Nunca confiar en precios enviados por el navegador:** el servidor recalcula el total leyendo `products` con la *service_role key*. Esta restricción sobrevive intacta a la migración.
- **`SUPABASE_SERVICE_ROLE_KEY` solo en variables de entorno de Vercel**, jamás en el repo ni en código que llegue al navegador. Es la llave que salta RLS: filtrarla equivale a entregar la base de datos completa.
- **`orders` no admite escritura por RLS**: solo la *service_role key* crea o modifica pedidos. El admin autenticado únicamente puede leerlos.
- **IDs `uuid`** para `products` y `orders`. Los IDs de pedido funcionan como token no adivinable porque `/api/order-status` no exige autenticación; IDs secuenciales harían enumerable toda la tabla de pedidos.
- **Nombres de columna en `snake_case`** (idiomático en Postgres). Solo cambian nombres internos: `created_at`, `updated_at`, `mp_preference_id`, `mp_payment_id`. Los campos que las funciones de renderizado ya leen (`id`, `status`, `total`, `customer`, `shipping`, `items`) conservan su nombre, y las claves *dentro* de los `jsonb` siguen en camelCase (`productId`, `qty`) porque las produce `buildOrderFromCart`, que no se modifica.
- **El campo `stockShortfall` desaparece.** La sobreventa ahora es imposible por construcción (`CHECK (stock >= 0)` + `UPDATE ... WHERE stock >= qty`), así que no hay nada que señalizar.
- Moneda COP, envío gratis, alcance Colombia: sin cambios.

## Archivos que NO se tocan

Ni su código ni sus tests. Verificar al final que siguen pasando sin modificación:
`api/_lib/orderPricing.js`, `api/_lib/mercadopago.js`, `api/_lib/resend.js`, `api/_lib/escapeHtml.js`,
`src/cart.js`, `src/cartPage.js`, `src/checkout.js`, `src/escapeHtml.js`, y las funciones puras de
renderizado/validación dentro de `catalog.js`, `adminProducts.js`, `adminOrders.js` (solo cambian sus
`mount*`).

---

### Task 1: Dependencias y esquema SQL

**Files:**
- Modify: `package.json` (quitar `firebase-admin`, agregar `@supabase/supabase-js`)
- Create: `supabase/schema.sql`

**Interfaces:**
- Produces: el esquema que todas las tareas siguientes asumen — tablas `products`/`orders`/`admins`, función `is_admin()`, función RPC `confirm_order_payment(p_order_id uuid, p_payment_id text, p_status text) returns jsonb` con `outcome` ∈ `not_found | already_paid | not_approved | paid`.

- [ ] **Step 1: Actualizar `package.json`**

Quitar `"firebase-admin": "^12.3.1"` de `dependencies` y agregar `"@supabase/supabase-js": "^2.45.0"`. El resto del archivo queda igual.

- [ ] **Step 2: Crear `supabase/schema.sql`**

```sql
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
  mp_preference_id text,
  mp_payment_id    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index orders_created_at_idx on orders (created_at desc);

-- ---------- Identidad del admin ----------

create table admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table admins enable row level security;  -- sin politicas: nadie la lee con la anon key

create or replace function is_admin() returns boolean
language sql security definer stable as $$
  select exists (select 1 from admins where user_id = auth.uid());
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
language plpgsql security definer as $$
declare
  v_order   orders%rowtype;
  v_item    jsonb;
  v_updated integer;
begin
  select * into v_order from orders where id = p_order_id for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Solo `paid` es terminal: un pago rechazado puede reintentarse contra la misma
  -- preferencia y llegar despues como aprobado.
  if v_order.status = 'paid' then
    return jsonb_build_object('outcome', 'already_paid');
  end if;

  if p_status <> 'approved' then
    update orders
       set status = p_status, mp_payment_id = p_payment_id, updated_at = now()
     where id = p_order_id;
    return jsonb_build_object('outcome', 'not_approved');
  end if;

  for v_item in select * from jsonb_array_elements(v_order.items) loop
    update products
       set stock = stock - (v_item->>'qty')::int, updated_at = now()
     where id = (v_item->>'productId')::uuid
       and stock >= (v_item->>'qty')::int;

    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      -- Revierte toda la transaccion, incluidos los descuentos ya aplicados.
      raise exception 'stock insuficiente para el producto %', v_item->>'productId';
    end if;
  end loop;

  update orders
     set status = 'paid', mp_payment_id = p_payment_id, updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('outcome', 'paid', 'order', to_jsonb(v_order));
end $$;
```

- [ ] **Step 3: Instalar dependencias**

Run: `npm install`
Expected: `firebase-admin` desaparece de `node_modules`, `@supabase/supabase-js` se instala. Sin errores.

- [ ] **Step 4: Confirmar que la suite sigue corriendo**

Run: `npm test`
Expected: FALLAN los tests que importan `firebase-admin` (`tests/firebaseAdmin.test.js` y los que mockean `api/_lib/firebaseAdmin.js`). **Esto es esperado en este punto**: las tareas 2-11 los reemplazan. Anotar en el reporte cuáles fallan y cuántos siguen verdes, sin intentar arreglarlos todavía.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json supabase/schema.sql
git commit -m "feat: esquema SQL de Supabase y cambio de dependencia"
```

---

### Task 2: Cliente de servidor (`api/_lib/supabaseAdmin.js`)

**Files:**
- Create: `api/_lib/supabaseAdmin.js`
- Test: `tests/supabaseAdmin.test.js`
- Delete: `api/_lib/firebaseAdmin.js`, `tests/firebaseAdmin.test.js`

**Interfaces:**
- Produces: `getSupabaseAdmin()` → cliente de Supabase con la *service_role key* (salta RLS). Consumido por Tasks 3, 4, 5.

- [ ] **Step 1: Escribir el test**

```js
// tests/supabaseAdmin.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreateClient = vi.fn(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args) => mockCreateClient(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe('getSupabaseAdmin', () => {
  it('lanza error claro si falta SUPABASE_URL', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_URL/);
  });

  it('lanza error claro si falta SUPABASE_SERVICE_ROLE_KEY', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('crea el cliente con la service role key y sin persistir sesion', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    getSupabaseAdmin();
    expect(mockCreateClient).toHaveBeenCalledWith(
      'https://demo.supabase.co',
      'service-key',
      expect.objectContaining({ auth: expect.objectContaining({ persistSession: false }) })
    );
  });

  it('reutiliza el mismo cliente entre llamadas', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    const a = getSupabaseAdmin();
    const b = getSupabaseAdmin();
    expect(a).toBe(b);
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/supabaseAdmin.test.js`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Implementar `api/_lib/supabaseAdmin.js`**

```js
import { createClient } from '@supabase/supabase-js';

let client = null;

// Usa la service_role key: SALTA las politicas RLS por diseño. Solo puede vivir en
// las funciones serverless, jamas en codigo que llegue al navegador.
export function getSupabaseAdmin() {
  if (client) return client;

  const url = process.env.SUPABASE_URL;
  if (!url) {
    throw new Error('SUPABASE_URL no esta configurado en las variables de entorno');
  }
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY no esta configurado en las variables de entorno');
  }

  client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/supabaseAdmin.test.js`
Expected: PASS — 4 tests.

- [ ] **Step 5: Borrar los archivos de Firebase que este módulo reemplaza**

```bash
git rm api/_lib/firebaseAdmin.js tests/firebaseAdmin.test.js
```

- [ ] **Step 6: Commit**

```bash
git add api/_lib/supabaseAdmin.js tests/supabaseAdmin.test.js
git commit -m "feat: cliente de servidor de Supabase, reemplaza el Admin SDK de Firebase"
```

---

### Task 3: `/api/order-status` sobre Supabase

**Files:**
- Modify: `api/order-status.js`
- Test: `tests/order-status.test.js` (reescribir los mocks)

**Interfaces:**
- Consumes: `getSupabaseAdmin` (Task 2).
- Produces: el mismo contrato HTTP de antes — `GET /api/order-status?id=<uuid>` → `200 {orderId, status, items, total, customer:{nombre}}` | `400 MISSING_ID` | `404 NOT_FOUND`. Los consumidores (`src/orderConfirmation.js`) no cambian.

- [ ] **Step 1: Reescribir el test**

```js
// tests/order-status.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));

function makeReqRes(query, method = 'GET') {
  const req = { method, query };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
  return { req, res };
}

// Fake encadenable: .from().select().eq().maybeSingle()
function makeSupabase(result) {
  const maybeSingle = vi.fn(async () => result);
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from }, from, select, eq, maybeSingle };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/order-status', () => {
  it('rechaza metodos distintos de GET', async () => {
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({}, 'POST');
    await handler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('rechaza si falta el id', async () => {
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({});
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('MISSING_ID');
  });

  it('devuelve 404 si el pedido no existe', async () => {
    const { client } = makeSupabase({ data: null, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'no-existe' });
    await handler(req, res);
    expect(res.statusCode).toBe(404);
    expect(res.body.error).toBe('NOT_FOUND');
  });

  it('devuelve 502 si Supabase falla', async () => {
    const { client } = makeSupabase({ data: null, error: { message: 'boom' } });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'order-1' });
    await handler(req, res);
    expect(res.statusCode).toBe(502);
  });

  it('devuelve el resumen del pedido, exponiendo solo el nombre del cliente', async () => {
    const row = {
      id: 'order-1',
      status: 'paid',
      items: [{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }],
      total: 1000,
      customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
    };
    const { client, from } = makeSupabase({ data: row, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'order-1' });
    await handler(req, res);

    expect(from).toHaveBeenCalledWith('orders');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      orderId: 'order-1',
      status: 'paid',
      items: row.items,
      total: 1000,
      customer: { nombre: 'Ana' },
    });
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/order-status.test.js`
Expected: FAIL — el handler todavía usa Firestore.

- [ ] **Step 3: Reescribir `api/order-status.js`**

```js
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }

  const { id } = req.query || {};
  if (!id) {
    res.status(400).json({ error: 'MISSING_ID' });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('orders')
    .select('id, status, items, total, customer')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }
  if (!data) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  // Solo el nombre: el resto de los datos del cliente no son publicos.
  res.status(200).json({
    orderId: data.id,
    status: data.status,
    items: data.items,
    total: data.total,
    customer: { nombre: data.customer?.nombre },
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/order-status.test.js`
Expected: PASS — 5 tests.

- [ ] **Step 5: Commit**

```bash
git add api/order-status.js tests/order-status.test.js
git commit -m "feat: /api/order-status consulta Supabase"
```

---

### Task 4: `/api/create-order` sobre Supabase

**Files:**
- Modify: `api/create-order.js`
- Test: `tests/create-order.test.js` (reescribir los mocks; conservar las aserciones de negocio)

**Interfaces:**
- Consumes: `buildOrderFromCart` (sin cambios), `getSupabaseAdmin` (Task 2), `createPreference` (sin cambios).
- Produces: mismo contrato HTTP — `POST /api/create-order` con `{items, customer, shipping}` → `200 {orderId, initPoint}`. `src/checkout.js` no cambia.

- [ ] **Step 1: Reescribir el test**

```js
// tests/create-order.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();
const mockCreatePreference = vi.fn();

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));
vi.mock('../api/_lib/mercadopago.js', () => ({
  createPreference: (...args) => mockCreatePreference(...args),
}));

function makeReqRes(body, method = 'POST') {
  const req = { method, body };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
  return { req, res };
}

// Fake de Supabase con dos caminos:
//   .from('products').select('*').in('id', ids)      -> { data: productRows }
//   .from('orders').insert(row).select().single()    -> { data: { id } }
//   .from('orders').update(patch).eq('id', id)       -> { error: null }
function makeSupabase({ productRows = [], insertResult, updateError = null } = {}) {
  const inserted = [];
  const updates = [];

  const client = {
    from: vi.fn((table) => {
      if (table === 'products') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(async () => ({ data: productRows, error: null })),
          })),
        };
      }
      if (table === 'orders') {
        return {
          insert: vi.fn((row) => {
            inserted.push(row);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => insertResult),
              })),
            };
          }),
          update: vi.fn((patch) => {
            updates.push(patch);
            return { eq: vi.fn(async () => ({ error: updateError })) };
          }),
        };
      }
      throw new Error('tabla inesperada: ' + table);
    }),
  };
  return { client, inserted, updates };
}

const validCustomer = { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' };
const validShipping = { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SITE_URL = 'https://tienda.example';
});

describe('POST /api/create-order', () => {
  it('rechaza metodos distintos de POST', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes(null, 'GET');
    await handler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('rechaza carrito vacio', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({ items: [], customer: validCustomer, shipping: validShipping });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('EMPTY_CART');
  });

  it('rechaza datos de cliente incompletos', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: '', telefono: '', correo: '' },
      shipping: validShipping,
    });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_CUSTOMER');
  });

  it('rechaza datos de envio incompletos', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: { direccion: '', ciudad: '', departamento: '' },
    });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_SHIPPING');
  });

  it('crea el pedido y la preferencia en el camino feliz', async () => {
    const { client, inserted, updates } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ orderId: 'order-1', initPoint: 'https://mp.example/pay' });
    expect(inserted[0]).toMatchObject({ status: 'pending', total: 1000 });
    expect(updates[0]).toMatchObject({ mp_preference_id: 'pref-1' });
  });

  it('el total se calcula con el precio de la base, ignorando lo que mande el cliente', async () => {
    const { client, inserted } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 2500000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 2, price: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(inserted[0].total).toBe(5000000);
  });

  it('rechaza con 400 si el producto no tiene stock suficiente', async () => {
    const { client } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 0, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INSUFFICIENT_STOCK');
  });

  it('devuelve 502 si falla la insercion del pedido', async () => {
    const { client } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: null, error: { message: 'boom' } },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body.error).toBe('DB_ERROR');
  });

  it('marca el pedido como failed si Mercado Pago falla', async () => {
    const { client, updates } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-2' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreatePreference.mockRejectedValue(new Error('MP caido'));

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body.error).toBe('MP_PREFERENCE_FAILED');
    expect(updates[0]).toMatchObject({ status: 'failed' });
  });

  it('solo guarda los campos conocidos de cliente y envio, recortados a 200 caracteres', async () => {
    const { client, inserted } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { ...validCustomer, nombre: 'A'.repeat(500), isAdmin: true },
      shipping: { ...validShipping, notas: 'campo inesperado' },
    });
    await handler(req, res);

    expect(Object.keys(inserted[0].customer).sort()).toEqual(['correo', 'nombre', 'telefono']);
    expect(inserted[0].customer.isAdmin).toBeUndefined();
    expect(inserted[0].customer.nombre).toHaveLength(200);
    expect(inserted[0].shipping.notas).toBeUndefined();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/create-order.test.js`
Expected: FAIL — el handler todavía usa Firestore.

- [ ] **Step 3: Reescribir `api/create-order.js`**

Mantener intactos `MAX_FIELD_LENGTH`, `CUSTOMER_FIELDS`, `SHIPPING_FIELDS` y `pickFields` tal como están hoy. Cambiar solo la capa de datos:

```js
import { buildOrderFromCart } from './_lib/orderPricing.js';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { createPreference } from './_lib/mercadopago.js';

const MAX_FIELD_LENGTH = 200;
const CUSTOMER_FIELDS = ['nombre', 'telefono', 'correo'];
const SHIPPING_FIELDS = ['direccion', 'ciudad', 'departamento', 'codigoPostal', 'pais'];

// El cuerpo de la peticion es publico: nunca se guarda tal cual. Solo se copian los
// campos conocidos y se recorta su longitud (truncar, no rechazar el pedido entero).
function pickFields(source, fields) {
  const picked = {};
  for (const field of fields) {
    const value = source?.[field];
    picked[field] = value === undefined || value === null ? '' : String(value).slice(0, MAX_FIELD_LENGTH);
  }
  return picked;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const { items, customer, shipping } = req.body || {};

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'EMPTY_CART', message: 'El carrito esta vacio' });
    return;
  }
  if (!customer?.nombre || !customer?.telefono || !customer?.correo) {
    res.status(400).json({ error: 'INVALID_CUSTOMER', message: 'Faltan datos del cliente' });
    return;
  }
  if (!shipping?.direccion || !shipping?.ciudad || !shipping?.departamento) {
    res.status(400).json({ error: 'INVALID_SHIPPING', message: 'Faltan datos de envio' });
    return;
  }

  const supabase = getSupabaseAdmin();

  // Los precios SIEMPRE salen de la base, nunca del cuerpo de la peticion.
  const productIds = [...new Set(items.map((item) => item.productId))];
  const { data: productRows, error: productsError } = await supabase
    .from('products')
    .select('*')
    .in('id', productIds);

  if (productsError) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  const productsById = {};
  for (const row of productRows ?? []) productsById[row.id] = row;

  const priced = buildOrderFromCart(items, productsById);
  if (!priced.ok) {
    res.status(400).json({ error: priced.error, message: priced.message });
    return;
  }

  const { data: order, error: insertError } = await supabase
    .from('orders')
    .insert({
      items: priced.items,
      customer: pickFields(customer, CUSTOMER_FIELDS),
      shipping: pickFields(shipping, SHIPPING_FIELDS),
      total: priced.total,
      status: 'pending',
    })
    .select()
    .single();

  if (insertError || !order) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  const siteUrl = process.env.SITE_URL || 'http://localhost:3000';

  let preference;
  try {
    preference = await createPreference({
      orderId: order.id,
      items: priced.items,
      backUrls: {
        success: `${siteUrl}/tienda/gracias.html?id=${order.id}`,
        failure: `${siteUrl}/tienda/pago-fallido.html?id=${order.id}`,
        pending: `${siteUrl}/tienda/gracias.html?id=${order.id}`,
      },
      notificationUrl: `${siteUrl}/api/mp-webhook`,
    });
  } catch (err) {
    // Best effort: si tampoco se puede marcar como fallido, igual hay que
    // responder al cliente en vez de dejar la peticion colgada.
    try {
      await supabase
        .from('orders')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', order.id);
    } catch (updateErr) {
      // ignorado a proposito
    }
    res.status(502).json({ error: 'MP_PREFERENCE_FAILED' });
    return;
  }

  await supabase
    .from('orders')
    .update({ mp_preference_id: preference.id, updated_at: new Date().toISOString() })
    .eq('id', order.id);

  res.status(200).json({ orderId: order.id, initPoint: preference.initPoint });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/create-order.test.js`
Expected: PASS — 10 tests.

- [ ] **Step 5: Commit**

```bash
git add api/create-order.js tests/create-order.test.js
git commit -m "feat: /api/create-order escribe en Supabase"
```

---

### Task 5: `/api/mp-webhook` sobre la función RPC

**Files:**
- Modify: `api/mp-webhook.js`
- Test: `tests/mp-webhook.test.js` (reescribir: ya no hay transacción que simular, solo la RPC)

**Interfaces:**
- Consumes: `getSupabaseAdmin` (Task 2), `getPayment` (sin cambios), `sendOrderPaidEmail` (sin cambios), y la RPC `confirm_order_payment` (Task 1).
- Produces: mismo contrato HTTP. La atomicidad y la idempotencia ahora viven en Postgres, no en el handler.

- [ ] **Step 1: Reescribir el test**

```js
// tests/mp-webhook.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();
const mockGetPayment = vi.fn();
const mockSendEmail = vi.fn(async () => {});

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));
vi.mock('../api/_lib/mercadopago.js', () => ({
  getPayment: (...args) => mockGetPayment(...args),
}));
vi.mock('../api/_lib/resend.js', () => ({
  sendOrderPaidEmail: (...args) => mockSendEmail(...args),
}));

function makeReqRes(body, query = {}) {
  const req = { method: 'POST', body, query };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
  return { req, res };
}

function makeSupabase(rpcResult) {
  const rpc = vi.fn(async () => rpcResult);
  return { client: { rpc }, rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/mp-webhook', () => {
  it('ignora notificaciones que no son de tipo payment', async () => {
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'merchant_order', data: { id: 'mo-1' } });
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ignored: true, reason: 'not a payment notification' });
    expect(mockGetPayment).not.toHaveBeenCalled();
  });

  it('rechaza si falta el id del pago', async () => {
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({});
    await handler(req, res);
    expect(res.statusCode).toBe(400);
  });

  it('devuelve 502 si no se puede consultar el pago en Mercado Pago', async () => {
    mockGetPayment.mockRejectedValue(new Error('MP caido'));
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);
    expect(res.statusCode).toBe(502);
  });

  it('llama a la RPC con el estado real del pago, no el del cuerpo de la peticion', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const { client, rpc } = makeSupabase({
      data: { outcome: 'paid', order: { items: [], customer: {}, shipping: {}, total: 0 } },
      error: null,
    });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/mp-webhook.js');
    // El cuerpo miente diciendo `rejected`; solo debe pesar lo que devuelve getPayment.
    const { req, res } = makeReqRes({ type: 'payment', status: 'rejected', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(rpc).toHaveBeenCalledWith('confirm_order_payment', {
      p_order_id: 'order-1',
      p_payment_id: 'pay-1',
      p_status: 'approved',
    });
    expect(res.statusCode).toBe(200);
  });

  it('envia el correo solo cuando la RPC responde outcome=paid', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const order = {
      items: [{ productId: 'p1', name: 'GDM', price: 1000, qty: 2 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 2000,
    };
    const { client } = makeSupabase({ data: { outcome: 'paid', order }, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-1', total: 2000 }));
    expect(res.statusCode).toBe(200);
  });

  it('no envia correo si el pedido ya estaba pagado (idempotencia en la RPC)', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const { client } = makeSupabase({ data: { outcome: 'already_paid' }, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('no envia correo si el pago no fue aprobado', async () => {
    mockGetPayment.mockResolvedValue({ status: 'rejected', external_reference: 'order-1' });
    const { client } = makeSupabase({ data: { outcome: 'not_approved' }, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('devuelve 502 si la RPC falla, para que Mercado Pago reintente', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const { client } = makeSupabase({ data: null, error: { message: 'stock insuficiente' } });
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('responde 200 aunque falle el envio del correo, y lo registra', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const { client } = makeSupabase({
      data: { outcome: 'paid', order: { items: [], customer: {}, shipping: {}, total: 0 } },
      error: null,
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockSendEmail.mockRejectedValueOnce(new Error('Resend caido'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/mp-webhook.test.js`
Expected: FAIL — el handler todavía usa transacciones de Firestore.

- [ ] **Step 3: Reescribir `api/mp-webhook.js`**

```js
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { getPayment } from './_lib/mercadopago.js';
import { sendOrderPaidEmail } from './_lib/resend.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  // El `notification_url` de la preferencia tambien recibe notificaciones de tipo
  // `merchant_order`. Ese id no es un id de pago: pasarlo a getPayment fallaria y
  // provocaria 502 + reintentos infinitos de Mercado Pago.
  const notificationType = req.body?.type || req.query?.topic;
  if (notificationType && notificationType !== 'payment') {
    res.status(200).json({ ignored: true, reason: 'not a payment notification' });
    return;
  }

  const paymentId = req.body?.data?.id || req.query?.['data.id'];
  if (!paymentId) {
    res.status(400).json({ error: 'MISSING_PAYMENT_ID' });
    return;
  }

  // Nunca se confia en el estado que trae el cuerpo del webhook: se consulta el pago real.
  let payment;
  try {
    payment = await getPayment(paymentId);
  } catch (err) {
    res.status(502).json({ error: 'MP_LOOKUP_FAILED' });
    return;
  }

  const orderId = payment.external_reference;
  if (!orderId) {
    res.status(200).json({ ignored: true });
    return;
  }

  // Toda la confirmacion (idempotencia, descuento de stock con guarda de sobreventa y
  // cambio de estado) ocurre dentro de una unica transaccion de Postgres.
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc('confirm_order_payment', {
    p_order_id: orderId,
    p_payment_id: String(paymentId),
    p_status: payment.status,
  });

  if (error) {
    // Incluye el caso de stock insuficiente: la RPC lanza y revierte todo. Un 502
    // hace que Mercado Pago reintente, que es el comportamiento deseado.
    console.error(`[mp-webhook] fallo confirm_order_payment del pedido ${orderId}:`, error);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  if (data?.outcome === 'paid') {
    try {
      await sendOrderPaidEmail({ orderId, ...data.order });
    } catch (err) {
      // El pago SI se confirmo. Si respondieramos error, Mercado Pago reintentaria y la
      // RPC devolveria `already_paid`, asi que el correo se perderia igual.
      console.error(`[mp-webhook] fallo el envio del correo del pedido ${orderId}:`, err);
    }
  }

  res.status(200).json({ received: true });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/mp-webhook.test.js`
Expected: PASS — 9 tests.

- [ ] **Step 5: Commit**

```bash
git add api/mp-webhook.js tests/mp-webhook.test.js
git commit -m "feat: /api/mp-webhook confirma el pago con una RPC atomica de Postgres"
```

---

### Task 6: Cliente de navegador (`src/supabase-client.js`)

**Files:**
- Create: `src/supabase-config.example.js`
- Create: `src/supabase-config.js`
- Create: `src/supabase-client.js`
- Delete: `src/firebase-client.js`, `src/firebase-config.js`, `src/firebase-config.example.js`

**Interfaces:**
- Produces: `supabase` (cliente de navegador con la *anon key*). Consumido por Tasks 7, 8, 9, 10.

- [ ] **Step 1: Crear `src/supabase-config.example.js`**

```js
// Estos valores NO son secretos: la seguridad la dan las politicas RLS de Postgres.
// Se versionan en el repo para que el deploy funcione (igual que la config web de Firebase).
export const supabaseConfig = {
  url: "https://TU-PROYECTO.supabase.co",
  anonKey: "TU_ANON_KEY",
};
```

- [ ] **Step 2: Crear `src/supabase-config.js`** con el mismo contenido

```bash
cp src/supabase-config.example.js src/supabase-config.js
```

- [ ] **Step 3: Crear `src/supabase-client.js`**

```js
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { supabaseConfig } from './supabase-config.js';

export const supabase = createClient(supabaseConfig.url, supabaseConfig.anonKey);
```

- [ ] **Step 4: Borrar los archivos de Firebase que este módulo reemplaza**

```bash
git rm src/firebase-client.js src/firebase-config.js src/firebase-config.example.js
```

- [ ] **Step 5: Commit**

```bash
git add src/supabase-config.example.js src/supabase-config.js src/supabase-client.js
git commit -m "feat: cliente de navegador de Supabase, reemplaza el de Firebase"
```

Nota: `src/supabase-config.js` SÍ se versiona (a diferencia de lo que originalmente se hizo con `firebase-config.js`, que rompió el deploy y hubo que corregir). Verificar que `.gitignore` no lo excluya.

---

### Task 7: Autenticación del panel admin sobre Supabase Auth

**Files:**
- Modify: `src/adminAuth.js`
- Test: `tests/adminAuth.test.js`

**Interfaces:**
- Consumes: `supabase` (Task 6).
- Produces: `decideRedirect(user, currentPath)` (pura, sin cambios de firma), `guardAdminPage(onAuthenticated)`, `mountLoginPage(form)`. Tasks 9 y 10 importan `guardAdminPage` igual que antes.

- [ ] **Step 1: Reescribir el test**

`decideRedirect` no cambia; se agregan mocks del cliente de Supabase para que el módulo se pueda importar en Node.

```js
// tests/adminAuth.test.js
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({
  supabase: { auth: { getSession: vi.fn(), onAuthStateChange: vi.fn(), signInWithPassword: vi.fn() } },
}));

const { decideRedirect } = await import('../src/adminAuth.js');

describe('decideRedirect', () => {
  it('redirige a login si no hay usuario y no esta en login', () => {
    expect(decideRedirect(null, '/admin/productos.html')).toBe('/admin/login.html');
  });

  it('no redirige si no hay usuario pero ya esta en login', () => {
    expect(decideRedirect(null, '/admin/login.html')).toBeNull();
  });

  it('redirige a productos si hay usuario y esta en login', () => {
    expect(decideRedirect({ id: '1' }, '/admin/login.html')).toBe('/admin/productos.html');
  });

  it('no redirige si hay usuario y no esta en login', () => {
    expect(decideRedirect({ id: '1' }, '/admin/productos.html')).toBeNull();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/adminAuth.test.js`
Expected: FAIL — el módulo todavía importa `./firebase-client.js`.

- [ ] **Step 3: Reescribir `src/adminAuth.js`**

```js
import { supabase } from './supabase-client.js';

export function decideRedirect(user, currentPath) {
  const isLoginPage = currentPath.endsWith('/login.html');
  if (!user && !isLoginPage) return '/admin/login.html';
  if (user && isLoginPage) return '/admin/productos.html';
  return null;
}

export async function guardAdminPage(onAuthenticated) {
  const { data } = await supabase.auth.getSession();
  const user = data?.session?.user ?? null;

  const redirect = decideRedirect(user, window.location.pathname);
  if (redirect) {
    window.location.href = redirect;
    return;
  }
  if (user) onAuthenticated(user);
}

export function mountLoginPage(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const msg = form.querySelector('.login-msg');

    const { error } = await supabase.auth.signInWithPassword({
      email: data.correo,
      password: data.password,
    });

    if (error) {
      msg.textContent = 'Correo o contraseña incorrectos.';
      return;
    }
    window.location.href = '/admin/productos.html';
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/adminAuth.test.js`
Expected: PASS — 4 tests.

- [ ] **Step 5: Commit**

```bash
git add src/adminAuth.js tests/adminAuth.test.js
git commit -m "feat: login del admin con Supabase Auth"
```

---

### Task 8: Catálogo público sobre Supabase

**Files:**
- Modify: `src/catalog.js` (solo `mountCatalog`)
- Modify: `tienda/index.html` (el import del cliente)
- Test: `tests/catalog.test.js` (ajustar el mock del módulo de cliente)

**Interfaces:**
- Consumes: `supabase` (Task 6), `addItem` (sin cambios).
- Produces: `mountCatalog(container, storage)` — **cambia la firma**: ya no recibe `db` como segundo argumento, porque el cliente se importa directamente. `tienda/index.html` se actualiza en consecuencia.

- [ ] **Step 1: Ajustar el test**

Las funciones puras `renderProductCard`/`renderCatalog` no cambian. Solo cambia el mock del módulo de cliente en la cabecera del archivo:

```js
// tests/catalog.test.js — reemplazar el mock de firebase-client por:
vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));
```

El resto del archivo (todos los `describe`/`it` existentes de `renderProductCard` y `renderCatalog`) queda **exactamente igual**.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/catalog.test.js`
Expected: FAIL — `src/catalog.js` todavía importa `./firebase-client.js`.

- [ ] **Step 3: Reescribir el encabezado y `mountCatalog` de `src/catalog.js`**

Cambiar el import de la cabecera a `import { supabase } from './supabase-client.js';` y reemplazar `mountCatalog` por:

```js
export async function mountCatalog(container, storage) {
  const { addItem } = await import('./cart.js');

  // La politica RLS ya filtra por `active = true`, pero se pide explicito para
  // no depender de la politica y dejar la intencion visible en el codigo.
  const { data: products, error } = await supabase
    .from('products')
    .select('*')
    .eq('active', true);

  if (error) {
    container.innerHTML = '<p>No pudimos cargar los productos. Intenta de nuevo mas tarde.</p>';
    return;
  }

  container.innerHTML = renderCatalog(products ?? []);

  container.querySelectorAll('.agregar-carrito').forEach((button) => {
    button.addEventListener('click', () => {
      const product = (products ?? []).find((p) => p.id === button.dataset.id);
      if (product) {
        addItem(storage, { productId: product.id, name: product.name, price: product.price }, 1);
        button.textContent = 'Agregado ✓';
        setTimeout(() => { button.textContent = 'Agregar al carrito'; }, 1500);
      }
    });
  });
}
```

(El manejo de error cierra además un hallazgo diferido de la revisión anterior: `mountCatalog` no tenía try/catch y dejaba la página en "Cargando productos..." para siempre.)

- [ ] **Step 4: Actualizar el `<script>` de `tienda/index.html`**

```html
<script type="module">
  import { mountCatalog } from '../src/catalog.js';
  mountCatalog(document.getElementById('catalogo'), window.localStorage);
</script>
```

- [ ] **Step 5: Correr el test y verificar que pasa**

Run: `npx vitest run tests/catalog.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/catalog.js tests/catalog.test.js tienda/index.html
git commit -m "feat: catalogo publico lee productos desde Supabase"
```

---

### Task 9: Panel admin de productos sobre Supabase

**Files:**
- Modify: `src/adminProducts.js` (solo `mountProductsPage`)
- Test: `tests/adminProducts.test.js` (ajustar el mock)

**Interfaces:**
- Consumes: `supabase` (Task 6).
- Produces: `mountProductsPage(container, form)` — misma firma. `validateProductForm` y `renderProductRow` no cambian.

- [ ] **Step 1: Ajustar el mock del test**

```js
// tests/adminProducts.test.js — reemplazar el mock de firebase-client por:
vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));
```

El resto del archivo queda igual.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/adminProducts.test.js`
Expected: FAIL — el módulo todavía importa `./firebase-client.js`.

- [ ] **Step 3: Reescribir el encabezado y `mountProductsPage` de `src/adminProducts.js`**

Cambiar el import de la cabecera a `import { supabase } from './supabase-client.js';` y reemplazar `mountProductsPage` por:

```js
export async function mountProductsPage(container, form) {
  let products = [];
  const submitButton = form.querySelector('button[type="submit"]');
  const idInput = form.querySelector('input[name="productId"]');

  function resetFormToCreateMode() {
    form.reset();
    submitButton.textContent = 'Agregar producto';
  }

  async function repaint() {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      container.innerHTML = '<tr><td colspan="5">Error al cargar productos.</td></tr>';
      return;
    }

    products = data ?? [];
    container.innerHTML = products.map(renderProductRow).join('') || '<tr><td colspan="5">Sin productos aun.</td></tr>';

    container.querySelectorAll('.toggle-active').forEach((button) => {
      button.addEventListener('click', async () => {
        const product = products.find((p) => p.id === button.dataset.id);
        const { error: toggleError } = await supabase
          .from('products')
          .update({ active: !product.active, updated_at: new Date().toISOString() })
          .eq('id', product.id);
        if (!toggleError) repaint();
      });
    });

    container.querySelectorAll('.edit-product').forEach((button) => {
      button.addEventListener('click', () => {
        const product = products.find((p) => p.id === button.dataset.id);
        idInput.value = product.id;
        form.elements.name.value = product.name;
        form.elements.slug.value = product.slug;
        form.elements.description.value = product.description || '';
        form.elements.price.value = product.price;
        form.elements.stock.value = product.stock;
        form.elements.imageUrl.value = product.images?.[0] || '';
        submitButton.textContent = 'Guardar cambios';
        form.scrollIntoView({ behavior: 'smooth' });
      });
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const { ok, errors } = validateProductForm(data);
    const msg = form.querySelector('.product-msg');
    if (!ok) {
      msg.textContent = Object.values(errors)[0];
      return;
    }

    const payload = {
      name: data.name,
      slug: data.slug,
      description: data.description || '',
      price: Number(data.price),
      stock: Number(data.stock),
      images: data.imageUrl ? [data.imageUrl] : [],
      updated_at: new Date().toISOString(),
    };

    const { error } = data.productId
      ? await supabase.from('products').update(payload).eq('id', data.productId)
      : await supabase.from('products').insert({ ...payload, active: true });

    if (error) {
      msg.textContent = 'No se pudo guardar el producto. Intenta de nuevo.';
      return;
    }

    msg.textContent = data.productId ? 'Producto actualizado.' : 'Producto creado.';
    resetFormToCreateMode();
    repaint();
  });

  repaint();
}
```

(`resetFormToCreateMode` ya no limpia `idInput` a mano: `form.reset()` lo devuelve a su `value=""` declarado, cerrando el hallazgo menor de código muerto de la revisión anterior.)

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/adminProducts.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/adminProducts.js tests/adminProducts.test.js
git commit -m "feat: panel de productos gestiona el catalogo en Supabase"
```

---

### Task 10: Panel admin de pedidos sobre Supabase

**Files:**
- Modify: `src/adminOrders.js` (solo `mountOrdersPage`)
- Modify: `src/adminOrders.js` — corregir el fallback de `codigoPostal`
- Test: `tests/adminOrders.test.js` (ajustar el mock)

**Interfaces:**
- Consumes: `supabase` (Task 6).
- Produces: `mountOrdersPage(container, filterSelect)` — misma firma. Las funciones puras no cambian.

- [ ] **Step 1: Ajustar el mock del test**

```js
// tests/adminOrders.test.js — reemplazar el mock de firebase-client por:
vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));
```

El resto del archivo queda igual.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/adminOrders.test.js`
Expected: FAIL — el módulo todavía importa `./firebase-client.js`.

- [ ] **Step 3: Reescribir el encabezado y `mountOrdersPage` de `src/adminOrders.js`**

Cambiar el import de la cabecera a `import { supabase } from './supabase-client.js';` y reemplazar `mountOrdersPage` por:

```js
export async function mountOrdersPage(container, filterSelect) {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    container.innerHTML = '<tr><td colspan="5">Error al cargar pedidos.</td></tr>';
    return;
  }

  const allOrders = data ?? [];

  function repaint() {
    const filtered = filterOrdersByStatus(allOrders, filterSelect.value);
    container.innerHTML = renderOrdersTable(filtered);

    container.querySelectorAll('.ver-detalle').forEach((button) => {
      button.addEventListener('click', () => {
        const existing = container.querySelector(`[data-detalle-de="${button.dataset.id}"]`);
        if (existing) {
          existing.remove();
          return;
        }
        const order = allOrders.find((o) => o.id === button.dataset.id);
        button.closest('tr').insertAdjacentHTML('afterend', renderOrderDetail(order));
      });
    });
  }

  filterSelect.addEventListener('change', repaint);
  repaint();
}
```

(El manejo de error cierra el hallazgo diferido "sin error handling alrededor de la consulta de pedidos".)

- [ ] **Step 4: Corregir el fallback de `codigoPostal` en `renderOrderDetail`**

`pickFields` guarda `''` (no `null`) para los campos ausentes, y `??` no lo captura, así que hoy se muestra un paréntesis vacío. Cambiar dentro de `renderOrderDetail`:

```js
// de:
(${escapeHtml(order.shipping?.codigoPostal ?? 'sin codigo postal')})
// a:
(${escapeHtml(order.shipping?.codigoPostal || 'sin codigo postal')})
```

- [ ] **Step 5: Correr el test y verificar que pasa**

Run: `npx vitest run tests/adminOrders.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/adminOrders.js tests/adminOrders.test.js
git commit -m "feat: panel de pedidos lee desde Supabase y corrige el fallback de codigo postal"
```

---

### Task 11: Escapar los datos del cliente en las páginas públicas de confirmación

**Files:**
- Modify: `src/orderConfirmation.js`
- Test: `tests/orderConfirmation.test.js`

**Interfaces:**
- Consumes: `escapeHtml` de `src/escapeHtml.js` (ya existe).

Hallazgo pendiente de la revisión final anterior, sin relación con Supabase pero pendiente desde entonces: `renderOrderSummary` interpola el nombre del cliente y los nombres de producto sin escapar, y `/api/order-status` sirve esos datos a cualquiera que tenga el id del pedido. Un atacante puede hacer una compra con un payload como nombre y compartir el enlace `gracias.html?id=...` con una víctima.

- [ ] **Step 1: Escribir el test**

Agregar a `tests/orderConfirmation.test.js`:

```js
it('escapa el nombre del cliente y los nombres de producto', () => {
  const html = renderOrderSummary({
    orderId: 'order-1',
    status: 'paid',
    items: [{ name: '<script>alert(1)</script>', qty: 1 }],
    total: 1000,
    customer: { nombre: '<img src=x onerror=alert(2)>' },
  });
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('<img src=x');
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('&lt;img src=x');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run tests/orderConfirmation.test.js`
Expected: FAIL — el HTML contiene las etiquetas sin escapar.

- [ ] **Step 3: Aplicar el escapado en `src/orderConfirmation.js`**

Agregar el import en la cabecera, junto al de `clearCart`:

```js
import { clearCart } from './cart.js';
import { escapeHtml } from './escapeHtml.js';
```

Y reemplazar `renderOrderSummary` por:

```js
export function renderOrderSummary(order) {
  if (!order) return '<p>No encontramos tu pedido.</p>';
  // `nombre` y los nombres de producto los controla quien hace la compra, y
  // /api/order-status sirve el pedido a cualquiera que tenga el id: un enlace
  // compartido convierte esto en XSS almacenado si no se escapa.
  const itemsHtml = order.items
    .map((it) => `<li>${it.qty} x ${escapeHtml(it.name)}</li>`)
    .join('');
  return `
    <h2>Pedido de ${escapeHtml(order.customer?.nombre ?? '')}</h2>
    <p>Estado del pedido: <b>${escapeHtml(order.status)}</b></p>
    <ul>${itemsHtml}</ul>
    <p>Total: $${order.total.toLocaleString('es-CO')} COP</p>
  `;
}
```

`it.qty` y `order.total` son numéricos y no se escapan. `mountOrderConfirmation` no cambia.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run tests/orderConfirmation.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/orderConfirmation.js tests/orderConfirmation.test.js
git commit -m "fix: escapa los datos del cliente en las paginas publicas de confirmacion"
```

---

### Task 12: Test de integración sobre Supabase

**Files:**
- Modify: `tests/integration.test.js`

**Interfaces:**
- Consumes: los handlers de Tasks 4 y 5.

El test de integración actual simula Firestore (incluida su regla de lectura-tras-escritura). Con Postgres esa restricción desaparece: la atomicidad vive en la RPC. El fake se simplifica a un almacén en memoria más una implementación en JS de `confirm_order_payment` que respeta el mismo contrato (`outcome`, guarda de stock, idempotencia).

- [ ] **Step 1: Reescribir el fake y el test**

```js
// tests/integration.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();
const mockCreatePreference = vi.fn(async () => ({ id: 'pref-1', initPoint: 'https://mp.example/pay' }));
const mockGetPayment = vi.fn();
const mockSendEmail = vi.fn(async () => {});

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));
vi.mock('../api/_lib/mercadopago.js', () => ({
  createPreference: (...args) => mockCreatePreference(...args),
  getPayment: (...args) => mockGetPayment(...args),
}));
vi.mock('../api/_lib/resend.js', () => ({
  sendOrderPaidEmail: (...args) => mockSendEmail(...args),
}));

function makeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

// Fake de Supabase: almacen en memoria + una implementacion en JS de la RPC
// `confirm_order_payment` que respeta el mismo contrato que la funcion de Postgres.
function createFakeSupabase(initialProducts) {
  const store = {
    products: new Map(initialProducts.map((p) => [p.id, { ...p }])),
    orders: new Map(),
  };
  let orderSeq = 0;

  function selectFrom(table) {
    let rows = [...store[table].values()];
    const builder = {
      select: () => builder,
      eq(column, value) { rows = rows.filter((r) => r[column] === value); return builder; },
      in(column, values) { rows = rows.filter((r) => values.includes(r[column])); return builder; },
      order: () => builder,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve) => resolve({ data: rows, error: null }),
    };
    return builder;
  }

  const client = {
    from(table) {
      return {
        select: () => selectFrom(table),
        insert(row) {
          const id = table === 'orders' ? `order-${++orderSeq}` : row.id;
          const saved = { id, ...row };
          store[table].set(id, saved);
          return {
            select: () => ({ single: async () => ({ data: saved, error: null }) }),
            then: (resolve) => resolve({ data: [saved], error: null }),
          };
        },
        update(patch) {
          return {
            eq: async (column, value) => {
              for (const [key, row] of store[table]) {
                if (row[column] === value) store[table].set(key, { ...row, ...patch });
              }
              return { error: null };
            },
          };
        },
      };
    },

    async rpc(name, params) {
      if (name !== 'confirm_order_payment') throw new Error('rpc inesperada: ' + name);
      const order = store.orders.get(params.p_order_id);
      if (!order) return { data: { outcome: 'not_found' }, error: null };
      if (order.status === 'paid') return { data: { outcome: 'already_paid' }, error: null };

      if (params.p_status !== 'approved') {
        store.orders.set(order.id, { ...order, status: params.p_status, mp_payment_id: params.p_payment_id });
        return { data: { outcome: 'not_approved' }, error: null };
      }

      // Guarda de sobreventa: equivalente al `WHERE stock >= qty` de la funcion real.
      for (const item of order.items) {
        const product = store.products.get(item.productId);
        if (!product || product.stock < item.qty) {
          return { data: null, error: { message: 'stock insuficiente' } };
        }
      }
      for (const item of order.items) {
        const product = store.products.get(item.productId);
        store.products.set(product.id, { ...product, stock: product.stock - item.qty });
      }
      store.orders.set(order.id, { ...order, status: 'paid', mp_payment_id: params.p_payment_id });

      return { data: { outcome: 'paid', order }, error: null };
    },
  };

  return { client, store };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SITE_URL = 'https://tienda.example';
});

describe('integracion create-order -> mp-webhook', () => {
  it('crea un pedido de 2 productos y lo confirma descontando el stock de ambos', async () => {
    const { client, store } = createFakeSupabase([
      { id: 'p1', name: 'Galaxy Detector Max', price: 2500000, stock: 5, active: true },
      { id: 'p2', name: 'Bobina extra', price: 300000, stock: 3, active: true },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: createOrder } = await import('../api/create-order.js');
    const createRes = makeRes();
    await createOrder({
      method: 'POST',
      body: {
        items: [{ productId: 'p1', qty: 2 }, { productId: 'p2', qty: 1 }],
        customer: { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' },
        shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      },
    }, createRes);

    expect(createRes.statusCode).toBe(200);
    const { orderId } = createRes.body;
    expect(store.orders.get(orderId).status).toBe('pending');
    expect(store.orders.get(orderId).total).toBe(5300000);

    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: orderId });

    const { default: webhook } = await import('../api/mp-webhook.js');
    const hookRes = makeRes();
    await webhook({ method: 'POST', body: { type: 'payment', data: { id: 'pay-1' } }, query: {} }, hookRes);

    expect(hookRes.statusCode).toBe(200);
    expect(store.orders.get(orderId).status).toBe('paid');
    expect(store.products.get('p1').stock).toBe(3);
    expect(store.products.get('p2').stock).toBe(2);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('no descuenta stock dos veces si el webhook llega repetido', async () => {
    const { client, store } = createFakeSupabase([
      { id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: createOrder } = await import('../api/create-order.js');
    const createRes = makeRes();
    await createOrder({
      method: 'POST',
      body: {
        items: [{ productId: 'p1', qty: 2 }],
        customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
        shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      },
    }, createRes);
    const { orderId } = createRes.body;

    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: orderId });
    const { default: webhook } = await import('../api/mp-webhook.js');

    await webhook({ method: 'POST', body: { type: 'payment', data: { id: 'pay-1' } }, query: {} }, makeRes());
    await webhook({ method: 'POST', body: { type: 'payment', data: { id: 'pay-1' } }, query: {} }, makeRes());

    expect(store.products.get('p1').stock).toBe(3);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que pasa**

Run: `npx vitest run tests/integration.test.js`
Expected: PASS — 2 tests.

- [ ] **Step 3: Correr la suite completa**

Run: `npm test`
Expected: PASS — todos los archivos. Salida limpia, sin warnings.

- [ ] **Step 4: Commit**

```bash
git add tests/integration.test.js
git commit -m "test: integracion create-order -> webhook sobre el fake de Supabase"
```

---

### Task 13: Limpieza de Firebase y documentación

**Files:**
- Delete: `firebase.json`, `firestore.rules`
- Modify: `SETUP.md`
- Modify: `.env.example`
- Modify: `LEEME.txt` (si menciona Firebase)

**Interfaces:** ninguna — limpieza y documentación.

- [ ] **Step 1: Borrar los artefactos de Firebase restantes**

```bash
git rm firebase.json firestore.rules
```

- [ ] **Step 2: Verificar que no queda ninguna referencia a Firebase**

Run: `grep -ril "firebase\|firestore" --include="*.js" --include="*.html" --include="*.json" --include="*.txt" . | grep -v node_modules | grep -v package-lock | grep -v docs/`
Expected: sin resultados. Si aparece alguno, corregirlo antes de continuar.

- [ ] **Step 3: Actualizar `.env.example`**

Reemplazar la línea de `FIREBASE_SERVICE_ACCOUNT` por:

```bash
# URL del proyecto de Supabase (Settings -> API -> Project URL)
SUPABASE_URL=https://tu-proyecto.supabase.co

# Clave service_role de Supabase (Settings -> API -> service_role). SECRETA:
# salta todas las politicas RLS. Nunca la pongas en el navegador ni en el repo.
SUPABASE_SERVICE_ROLE_KEY=eyJ...
```

El resto de las variables (`MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL`) queda igual.

- [ ] **Step 4: Reescribir la sección 1 de `SETUP.md`**

Reemplazar toda la sección "1. Firebase" por:

```markdown
## 1. Supabase (base de datos y login admin)
1. Entra a https://supabase.com y crea un proyecto nuevo (plan gratuito). Guarda la contraseña
   de la base de datos que te pide al crearlo.
2. Ve a **SQL Editor**, pega el contenido completo de `supabase/schema.sql` y ejecutalo. Eso crea
   las tablas `products`, `orders` y `admins`, las politicas de seguridad (RLS) y la funcion
   `confirm_order_payment`.
3. Ve a **Authentication -> Users -> Add user** y crea tu usuario admin (correo + contraseña).
   Copia el **User UID** que aparece en la lista.
4. Vuelve al **SQL Editor** y registra ese UID como administrador:
   ```sql
   insert into admins (user_id) values ('PEGA-AQUI-TU-USER-UID');
   ```
5. Ve a **Authentication -> Providers -> Email** y desactiva **"Enable sign ups"**, para que
   nadie mas pueda crear una cuenta. Sin esto, cualquiera podria registrarse (aunque no seria
   admin, porque no estaria en la tabla `admins`).
6. Ve a **Settings -> API** y copia:
   - **Project URL** y **anon public key** -> pegalos en `src/supabase-config.js`. Estos valores
     NO son secretos (la seguridad la dan las politicas RLS) y se versionan en el repo.
   - **service_role key** -> va en la variable de entorno `SUPABASE_SERVICE_ROLE_KEY` de Vercel.
     Esta SI es secreta: salta todas las politicas. Nunca la pongas en el repo.
```

Renumerar las secciones siguientes y actualizar cualquier referencia cruzada a los pasos de Firebase.

- [ ] **Step 5: Correr la suite completa una última vez**

Run: `npm test`
Expected: PASS, salida limpia.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore: elimina Firebase y documenta la puesta en marcha con Supabase"
```

---

## Verificación manual (requiere el proyecto Supabase creado — la hace el usuario)

Estos pasos no son ejecutables por un agente sin credenciales reales. Quedan documentados para el usuario:

1. Ejecutar `supabase/schema.sql` en el SQL Editor del proyecto nuevo.
2. Crear el usuario admin, registrarlo en `admins`, desactivar el registro público.
3. Rellenar `src/supabase-config.js` y las variables de entorno de Vercel.
4. `vercel --prod` y comprobar: catálogo carga, login admin funciona, crear un producto lo hace visible en la tienda.
5. Compra de prueba con tarjeta de sandbox de Mercado Pago → verificar pedido `paid`, stock descontado y correo recibido.
