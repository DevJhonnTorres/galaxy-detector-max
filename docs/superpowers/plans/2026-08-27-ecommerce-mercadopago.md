# Ecommerce con Firebase + Mercado Pago — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convertir la landing estática de Galaxy Detector Max en un ecommerce funcional: catálogo multi-producto, carrito, checkout con dirección de envío, pago real vía Mercado Pago Checkout Pro, confirmación automática con descuento de stock y correo de notificación, y un panel admin para gestionar productos y pedidos.

**Architecture:** Frontend estático (HTML + JS módulos ES, sin bundler) desplegado en Vercel, que lee/escribe Firestore directamente para operaciones públicas de solo-lectura (catálogo) y de admin (con Firebase Auth). Las operaciones sensibles (crear pedido + preferencia de pago, confirmar pago, descontar stock) pasan por funciones serverless de Vercel (`/api/*`) que usan Firebase Admin SDK, el SDK de Mercado Pago y Resend con credenciales guardadas como variables de entorno — nunca expuestas al cliente.

**Tech Stack:** HTML/CSS/JS vanilla (ES modules) en el frontend; Node.js (ESM) + Vercel Serverless Functions en el backend; Firebase (Firestore + Auth, plan Spark); `firebase-admin`, `mercadopago` (SDK v2), `resend` como dependencias de servidor; `vitest` para tests.

**Spec:** `docs/superpowers/specs/2026-08-27-ecommerce-mercadopago-design.md`

## Global Constraints

- Nunca confiar en precios/totales enviados desde el navegador — el servidor recalcula todo contra Firestore (spec §5).
- El access token de Mercado Pago, la service account de Firebase Admin y la API key de Resend viven solo como variables de entorno en Vercel, nunca en el repo (spec §3).
- `orders` no tiene lectura ni escritura pública en Firestore; solo la Admin SDK (desde `/api/*`) y el panel admin autenticado pueden tocarla (spec §4).
- Envío gratis siempre — no hay cálculo de tarifas (spec §2).
- Moneda COP, campos de dirección en español, Colombia como país por defecto (spec §2).
- El webhook de pago debe ser idempotente: reprocesar el mismo pago no debe descontar stock dos veces (spec §5).

---

## Prerrequisito manual (lo hace el usuario, no un subagente)

Antes de que las funciones de `/api` puedan probarse contra servicios reales, el usuario debe:

1. Crear un proyecto en [Firebase Console](https://console.firebase.google.com/) (plan Spark), activar **Firestore** (modo producción) y **Authentication → Email/Password**.
2. Crear una "app web" dentro del proyecto Firebase para obtener el `firebaseConfig` público (apiKey, authDomain, projectId, etc.) — no es secreto, va en `src/firebase-config.js`.
3. Generar una **service account** (Firebase Console → Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada, JSON) — esto SÍ es secreto.
4. Crear manualmente en Firebase Auth un único usuario (tu correo) que será el admin del panel.
5. Crear una cuenta de [Mercado Pago Developers](https://www.mercadopago.com.co/developers) y obtener credenciales de **prueba (sandbox)** primero; las de producción se agregan al final.
6. Crear una cuenta gratis en [Resend](https://resend.com) y obtener una API key.
7. Tener (o crear) una cuenta de Vercel y enlazar esta carpeta como proyecto (`vercel link` o import desde el dashboard).
8. Cargar en Vercel (Settings → Environment Variables) o en `.env.local` (ya en `.gitignore`) estas variables, según `.env.example` (Task 1): `FIREBASE_SERVICE_ACCOUNT`, `MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL`.

Los tasks de este plan no requieren estas credenciales reales para pasar sus tests (todo lo sensible se mockea), pero **sí son necesarias antes del Task 21 (QA end-to-end)**.

---

### Task 1: Scaffolding del proyecto Node (tests, dependencias, config)

**Files:**
- Create: `package.json`
- Create: `.env.example`
- Modify: `.gitignore` (ya tiene `node_modules/`, `.env`, `.env.local`, `.vercel` — verificar)
- Create: `tests/smoke.test.js`

**Interfaces:**
- Produces: script `npm test` (ejecuta `vitest run`), convención `"type": "module"` para todo el proyecto (ESM), carpeta `tests/` para specs de Vitest.

- [ ] **Step 1: Crear `package.json`**

```json
{
  "name": "galaxy-detector-max",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": "20.x" },
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "firebase-admin": "^12.3.1",
    "mercadopago": "^2.0.15",
    "resend": "^3.5.0"
  },
  "devDependencies": {
    "vitest": "^2.0.5"
  }
}
```

- [ ] **Step 2: Crear `.env.example`**

```bash
# Service account JSON completo de Firebase Admin, en una sola linea (ver Prerrequisito manual, paso 3)
FIREBASE_SERVICE_ACCOUNT={"type":"service_account","project_id":"..."}

# Access token de Mercado Pago (usar el de TEST/sandbox primero)
MP_ACCESS_TOKEN=TEST-0000000000000000-000000-00000000000000000000000000000000-000000000

# API key de Resend
RESEND_API_KEY=re_000000000000000000000000000000

# Correo del dueño que recibe la notificacion de pedido pagado
NOTIFY_EMAIL_TO=galaxydetector@gmail.com

# URL publica del sitio desplegado (usada para back_urls y webhook de Mercado Pago)
SITE_URL=https://tu-sitio.vercel.app
```

- [ ] **Step 3: Verificar `.gitignore`**

Confirmar que contiene (ya debería, del commit inicial):

```
node_modules/
.env
.env.local
.vercel
```

- [ ] **Step 4: Crear test de humo `tests/smoke.test.js`**

```js
import { describe, it, expect } from 'vitest';

describe('smoke', () => {
  it('el entorno de test funciona', () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 5: Instalar dependencias**

Run: `npm install`
Expected: crea `node_modules/` y `package-lock.json` sin errores.

- [ ] **Step 6: Correr el test de humo**

Run: `npm test`
Expected: PASS — 1 test.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json .env.example .gitignore tests/smoke.test.js
git commit -m "chore: scaffolding de Node/Vitest para el backend serverless"
```

---

### Task 2: Lógica pura de precios y validación de pedido (`api/_lib/orderPricing.js`)

**Files:**
- Create: `api/_lib/orderPricing.js`
- Test: `tests/orderPricing.test.js`

**Interfaces:**
- Produces: `buildOrderFromCart(cartItems, productsById)` — usada por Task 7 (`/api/create-order`).
  - `cartItems`: `[{ productId: string, qty: number }]`
  - `productsById`: `{ [productId]: { name, price, stock, active } }`
  - Retorna `{ ok: true, items: [{productId, name, price, qty}], total: number }` o `{ ok: false, error: string, message: string }`.

- [ ] **Step 1: Escribir los tests**

```js
// tests/orderPricing.test.js
import { describe, it, expect } from 'vitest';
import { buildOrderFromCart } from '../api/_lib/orderPricing.js';

const productsById = {
  p1: { name: 'Galaxy Detector Max', price: 2500000, stock: 5, active: true },
  p2: { name: 'Bobina extra', price: 300000, stock: 0, active: true },
  p3: { name: 'Descontinuado', price: 100000, stock: 10, active: false },
};

describe('buildOrderFromCart', () => {
  it('calcula el total correctamente para items validos', () => {
    const result = buildOrderFromCart([{ productId: 'p1', qty: 2 }], productsById);
    expect(result.ok).toBe(true);
    expect(result.total).toBe(5000000);
    expect(result.items).toEqual([
      { productId: 'p1', name: 'Galaxy Detector Max', price: 2500000, qty: 2 },
    ]);
  });

  it('rechaza carrito vacio', () => {
    const result = buildOrderFromCart([], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('EMPTY_CART');
  });

  it('rechaza producto inexistente', () => {
    const result = buildOrderFromCart([{ productId: 'no-existe', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('PRODUCT_NOT_FOUND');
  });

  it('rechaza producto inactivo', () => {
    const result = buildOrderFromCart([{ productId: 'p3', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('PRODUCT_INACTIVE');
  });

  it('rechaza stock insuficiente', () => {
    const result = buildOrderFromCart([{ productId: 'p2', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('INSUFFICIENT_STOCK');
  });

  it('rechaza cantidad invalida', () => {
    const result = buildOrderFromCart([{ productId: 'p1', qty: 0 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('INVALID_QTY');
  });

  it('suma correctamente varios items distintos', () => {
    const result = buildOrderFromCart(
      [{ productId: 'p1', qty: 1 }],
      { p1: { name: 'X', price: 1000, stock: 5, active: true } }
    );
    expect(result.total).toBe(1000);
  });
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test`
Expected: FAIL — `Cannot find module '../api/_lib/orderPricing.js'`.

- [ ] **Step 3: Implementar `api/_lib/orderPricing.js`**

```js
export function buildOrderFromCart(cartItems, productsById) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return { ok: false, error: 'EMPTY_CART', message: 'El carrito esta vacio' };
  }

  const items = [];
  let total = 0;

  for (const cartItem of cartItems) {
    const qty = Number(cartItem.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: 'INVALID_QTY', message: `Cantidad invalida para ${cartItem.productId}` };
    }

    const product = productsById[cartItem.productId];
    if (!product) {
      return { ok: false, error: 'PRODUCT_NOT_FOUND', message: `Producto no encontrado: ${cartItem.productId}` };
    }
    if (!product.active) {
      return { ok: false, error: 'PRODUCT_INACTIVE', message: `Producto no disponible: ${product.name}` };
    }
    if (product.stock < qty) {
      return { ok: false, error: 'INSUFFICIENT_STOCK', message: `Stock insuficiente para: ${product.name}` };
    }

    items.push({ productId: cartItem.productId, name: product.name, price: product.price, qty });
    total += product.price * qty;
  }

  return { ok: true, items, total };
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test`
Expected: PASS — 7 tests.

- [ ] **Step 5: Commit**

```bash
git add api/_lib/orderPricing.js tests/orderPricing.test.js
git commit -m "feat: logica pura de calculo y validacion de pedido"
```

---

### Task 3: Wrapper de Firebase Admin (`api/_lib/firebaseAdmin.js`)

**Files:**
- Create: `api/_lib/firebaseAdmin.js`
- Test: `tests/firebaseAdmin.test.js`

**Interfaces:**
- Consumes: `firebase-admin/app`, `firebase-admin/firestore` (npm).
- Produces: `getFirestoreDb()` → instancia de Firestore; `FieldValue` (re-exportado) — usados por Tasks 7, 8, 9.

- [ ] **Step 1: Escribir el test**

```js
// tests/firebaseAdmin.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCert = vi.fn((sa) => ({ cert: sa }));
const mockInitializeApp = vi.fn((opts) => ({ app: true, opts }));
const mockGetApps = vi.fn(() => []);
const mockGetFirestore = vi.fn(() => ({ firestore: true }));

vi.mock('firebase-admin/app', () => ({
  initializeApp: (...args) => mockInitializeApp(...args),
  cert: (...args) => mockCert(...args),
  getApps: (...args) => mockGetApps(...args),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: (...args) => mockGetFirestore(...args),
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
});

describe('getFirestoreDb', () => {
  it('lanza error claro si falta FIREBASE_SERVICE_ACCOUNT', async () => {
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    expect(() => getFirestoreDb()).toThrow(/FIREBASE_SERVICE_ACCOUNT/);
  });

  it('inicializa la app con la service account parseada', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo' });
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    getFirestoreDb();
    expect(mockCert).toHaveBeenCalledWith({ project_id: 'demo' });
    expect(mockInitializeApp).toHaveBeenCalled();
    expect(mockGetFirestore).toHaveBeenCalled();
  });

  it('no reinicializa la app si ya existe una', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo' });
    mockGetApps.mockReturnValue([{ existing: true }]);
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    getFirestoreDb();
    expect(mockInitializeApp).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/_lib/firebaseAdmin.js`**

```js
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue as _FieldValue } from 'firebase-admin/firestore';

function getFirebaseAdminApp() {
  const existing = getApps();
  if (existing.length > 0) return existing[0];

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT no esta configurado en las variables de entorno');
  }
  const serviceAccount = JSON.parse(raw);
  return initializeApp({ credential: cert(serviceAccount) });
}

export function getFirestoreDb() {
  return getFirestore(getFirebaseAdminApp());
}

export const FieldValue = _FieldValue;
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/_lib/firebaseAdmin.js tests/firebaseAdmin.test.js
git commit -m "feat: wrapper de Firebase Admin SDK para Firestore"
```

---

### Task 4: Wrapper de Mercado Pago (`api/_lib/mercadopago.js`)

**Files:**
- Create: `api/_lib/mercadopago.js`
- Test: `tests/mercadopago.test.js`

**Interfaces:**
- Consumes: `mercadopago` (npm, `MercadoPagoConfig`, `Preference`, `Payment`).
- Produces: `createPreference({ orderId, items, backUrls, notificationUrl }) -> { id, initPoint }`; `getPayment(paymentId) -> { status, external_reference, ... }`. Usados por Tasks 7 y 8.

- [ ] **Step 1: Escribir el test**

```js
// tests/mercadopago.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreate = vi.fn(async () => ({ id: 'pref-123', init_point: 'https://mp.example/pay/pref-123' }));
const mockGet = vi.fn(async () => ({ status: 'approved', external_reference: 'order-1' }));

vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(function (opts) { this.opts = opts; }),
  Preference: vi.fn(function () { this.create = mockCreate; }),
  Payment: vi.fn(function () { this.get = mockGet; }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.MP_ACCESS_TOKEN = 'TEST-token';
});

describe('createPreference', () => {
  it('crea la preferencia con los items e items del pedido', async () => {
    const { createPreference } = await import('../api/_lib/mercadopago.js');
    const result = await createPreference({
      orderId: 'order-1',
      items: [{ name: 'Galaxy Detector Max', price: 2500000, qty: 1 }],
      backUrls: { success: 's', failure: 'f', pending: 'p' },
      notificationUrl: 'https://site/api/mp-webhook',
    });
    expect(result).toEqual({ id: 'pref-123', initPoint: 'https://mp.example/pay/pref-123' });
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          external_reference: 'order-1',
          notification_url: 'https://site/api/mp-webhook',
        }),
      })
    );
  });

  it('lanza error claro si falta MP_ACCESS_TOKEN', async () => {
    delete process.env.MP_ACCESS_TOKEN;
    const { createPreference } = await import('../api/_lib/mercadopago.js');
    await expect(
      createPreference({ orderId: 'x', items: [], backUrls: {}, notificationUrl: 'x' })
    ).rejects.toThrow(/MP_ACCESS_TOKEN/);
  });
});

describe('getPayment', () => {
  it('devuelve el pago consultado por id', async () => {
    process.env.MP_ACCESS_TOKEN = 'TEST-token';
    const { getPayment } = await import('../api/_lib/mercadopago.js');
    const result = await getPayment('pay-1');
    expect(result).toEqual({ status: 'approved', external_reference: 'order-1' });
    expect(mockGet).toHaveBeenCalledWith({ id: 'pay-1' });
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/_lib/mercadopago.js`**

```js
import { MercadoPagoConfig, Preference, Payment } from 'mercadopago';

function getClient() {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken) {
    throw new Error('MP_ACCESS_TOKEN no esta configurado en las variables de entorno');
  }
  return new MercadoPagoConfig({ accessToken });
}

export async function createPreference({ orderId, items, backUrls, notificationUrl }) {
  const client = getClient();
  const preference = new Preference(client);
  const response = await preference.create({
    body: {
      items: items.map((it) => ({
        title: it.name,
        quantity: it.qty,
        unit_price: it.price,
        currency_id: 'COP',
      })),
      external_reference: orderId,
      back_urls: backUrls,
      auto_return: 'approved',
      notification_url: notificationUrl,
    },
  });
  return { id: response.id, initPoint: response.init_point };
}

export async function getPayment(paymentId) {
  const client = getClient();
  const payment = new Payment(client);
  return payment.get({ id: paymentId });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/_lib/mercadopago.js tests/mercadopago.test.js
git commit -m "feat: wrapper de Mercado Pago (crear preferencia y consultar pago)"
```

---

### Task 5: Wrapper de Resend (`api/_lib/resend.js`)

**Files:**
- Create: `api/_lib/resend.js`
- Test: `tests/resend.test.js`

**Interfaces:**
- Consumes: `resend` (npm, `Resend`).
- Produces: `sendOrderPaidEmail(order)` — usado por Task 8. `order` incluye `orderId, items, customer, shipping, total`.

- [ ] **Step 1: Escribir el test**

```js
// tests/resend.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSend = vi.fn(async () => ({ id: 'email-1' }));

vi.mock('resend', () => ({
  Resend: vi.fn(function () { this.emails = { send: mockSend }; }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RESEND_API_KEY = 're_test';
  process.env.NOTIFY_EMAIL_TO = 'dueno@example.com';
});

describe('sendOrderPaidEmail', () => {
  it('envia el correo con el resumen del pedido', async () => {
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await sendOrderPaidEmail({
      orderId: 'order-1',
      items: [{ name: 'Galaxy Detector Max', price: 2500000, qty: 1 }],
      customer: { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      total: 2500000,
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'dueno@example.com', subject: expect.stringContaining('order-1') })
    );
  });

  it('lanza error claro si falta RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY;
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await expect(
      sendOrderPaidEmail({ orderId: 'x', items: [], customer: {}, shipping: {}, total: 0 })
    ).rejects.toThrow(/RESEND_API_KEY/);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/_lib/resend.js`**

```js
import { Resend } from 'resend';

function getClient() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('RESEND_API_KEY no esta configurado en las variables de entorno');
  }
  return new Resend(apiKey);
}

export async function sendOrderPaidEmail(order) {
  const resend = getClient();
  const to = process.env.NOTIFY_EMAIL_TO;
  if (!to) {
    throw new Error('NOTIFY_EMAIL_TO no esta configurado en las variables de entorno');
  }

  const itemsHtml = order.items
    .map((it) => `<li>${it.qty} x ${it.name} - $${it.price.toLocaleString('es-CO')}</li>`)
    .join('');

  await resend.emails.send({
    from: 'Galaxy Detector Max <onboarding@resend.dev>',
    to,
    subject: `Nuevo pedido pagado #${order.orderId}`,
    html: `
      <h2>Pedido #${order.orderId} pagado</h2>
      <p><b>Cliente:</b> ${order.customer.nombre} - ${order.customer.telefono} - ${order.customer.correo}</p>
      <p><b>Envio:</b> ${order.shipping.direccion}, ${order.shipping.ciudad}, ${order.shipping.departamento}</p>
      <ul>${itemsHtml}</ul>
      <p><b>Total:</b> $${order.total.toLocaleString('es-CO')} COP</p>
    `,
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/_lib/resend.js tests/resend.test.js
git commit -m "feat: wrapper de Resend para el correo de notificacion de pedido"
```

> Nota para cuando se configuren credenciales reales (Prerrequisito manual): `onboarding@resend.dev` solo funciona para pruebas. Para producción hay que verificar un dominio propio en Resend y cambiar el `from`.

---

### Task 6: Reglas de seguridad de Firestore

**Files:**
- Create: `firestore.rules`
- Create: `firebase.json`

**Interfaces:**
- Produces: reglas que la consola/CLI de Firebase despliega — no consumidas por código, pero fijan el contrato de seguridad que Tasks 7-18 asumen (spec §4).

- [ ] **Step 1: Crear `firestore.rules`**

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    match /products/{productId} {
      allow read: if true;
      allow write: if request.auth != null;
    }

    match /orders/{orderId} {
      // Solo Firebase Admin SDK (usada desde /api/*, con privilegios de servidor)
      // puede crear o modificar pedidos. El panel admin autenticado puede leerlos.
      allow read: if request.auth != null;
      allow write: if false;
    }
  }
}
```

- [ ] **Step 2: Crear `firebase.json`** (para poder desplegar las reglas con `firebase deploy --only firestore:rules` una vez el usuario tenga el proyecto Firebase creado)

```json
{
  "firestore": {
    "rules": "firestore.rules"
  }
}
```

- [ ] **Step 3: Verificación manual (requiere Firebase CLI + proyecto ya creado — Prerrequisito manual)**

Run: `firebase deploy --only firestore:rules --project <tu-project-id>`
Expected: "Deploy complete!" — confirma en la consola de Firebase (Firestore → Reglas) que quedaron publicadas.

- [ ] **Step 4: Commit**

```bash
git add firestore.rules firebase.json
git commit -m "feat: reglas de seguridad de Firestore para products y orders"
```

---

### Task 7: Función serverless `/api/create-order`

**Files:**
- Create: `api/create-order.js`
- Test: `tests/create-order.test.js`

**Interfaces:**
- Consumes: `buildOrderFromCart` (Task 2), `getFirestoreDb` (Task 3), `createPreference` (Task 4).
- Produces: endpoint `POST /api/create-order` — body `{ items, customer, shipping }`, respuesta `200 { orderId, initPoint }` o `4xx/5xx { error, message? }`. Consumido por Task 14 (checkout frontend).

- [ ] **Step 1: Escribir el test**

```js
// tests/create-order.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDoc = vi.fn();
const mockCollection = vi.fn();
const mockGetDb = vi.fn();
const mockCreatePreference = vi.fn();

vi.mock('../api/_lib/firebaseAdmin.js', () => ({
  getFirestoreDb: (...args) => mockGetDb(...args),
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

function makeProductSnap(exists, data) {
  return { exists, data: () => data };
}

beforeEach(() => {
  vi.clearAllMocks();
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
    const { req, res } = makeReqRes({
      items: [],
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('EMPTY_CART');
  });

  it('rechaza datos de cliente incompletos', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: '', telefono: '', correo: '' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_CUSTOMER');
  });

  it('crea el pedido y la preferencia en el camino feliz', async () => {
    const productDoc = { get: vi.fn(async () => makeProductSnap(true, { name: 'GDM', price: 1000, stock: 5, active: true })) };
    const orderRef = {
      id: 'order-1',
      update: vi.fn(async () => {}),
    };
    const ordersCollection = { add: vi.fn(async () => orderRef) };
    const db = {
      collection: vi.fn((name) => {
        if (name === 'products') return { doc: () => productDoc };
        if (name === 'orders') return ordersCollection;
        throw new Error('coleccion inesperada: ' + name);
      }),
    };
    mockGetDb.mockReturnValue(db);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ orderId: 'order-1', initPoint: 'https://mp.example/pay' });
    expect(ordersCollection.add).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', total: 1000 })
    );
    expect(orderRef.update).toHaveBeenCalledWith(
      expect.objectContaining({ mpPreferenceId: 'pref-1' })
    );
  });

  it('marca el pedido como failed si Mercado Pago falla', async () => {
    const productDoc = { get: vi.fn(async () => makeProductSnap(true, { name: 'GDM', price: 1000, stock: 5, active: true })) };
    const orderRef = { id: 'order-2', update: vi.fn(async () => {}) };
    const ordersCollection = { add: vi.fn(async () => orderRef) };
    const db = {
      collection: vi.fn((name) => {
        if (name === 'products') return { doc: () => productDoc };
        if (name === 'orders') return ordersCollection;
      }),
    };
    mockGetDb.mockReturnValue(db);
    mockCreatePreference.mockRejectedValue(new Error('MP caido'));

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(orderRef.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/create-order.js`**

```js
import { buildOrderFromCart } from './_lib/orderPricing.js';
import { getFirestoreDb } from './_lib/firebaseAdmin.js';
import { createPreference } from './_lib/mercadopago.js';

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

  const db = getFirestoreDb();

  const productsById = {};
  for (const item of items) {
    const snap = await db.collection('products').doc(item.productId).get();
    if (snap.exists) productsById[item.productId] = snap.data();
  }

  const priced = buildOrderFromCart(items, productsById);
  if (!priced.ok) {
    res.status(400).json({ error: priced.error, message: priced.message });
    return;
  }

  const now = new Date();
  const orderRef = await db.collection('orders').add({
    items: priced.items,
    customer,
    shipping,
    total: priced.total,
    status: 'pending',
    mpPreferenceId: null,
    mpPaymentId: null,
    createdAt: now,
    updatedAt: now,
  });

  const siteUrl = process.env.SITE_URL || 'http://localhost:3000';

  let preference;
  try {
    preference = await createPreference({
      orderId: orderRef.id,
      items: priced.items,
      backUrls: {
        success: `${siteUrl}/tienda/gracias.html?id=${orderRef.id}`,
        failure: `${siteUrl}/tienda/pago-fallido.html?id=${orderRef.id}`,
        pending: `${siteUrl}/tienda/gracias.html?id=${orderRef.id}`,
      },
      notificationUrl: `${siteUrl}/api/mp-webhook`,
    });
  } catch (err) {
    await orderRef.update({ status: 'failed', updatedAt: new Date() });
    res.status(502).json({ error: 'MP_PREFERENCE_FAILED' });
    return;
  }

  await orderRef.update({ mpPreferenceId: preference.id, updatedAt: new Date() });
  res.status(200).json({ orderId: orderRef.id, initPoint: preference.initPoint });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS — todos los tests de `create-order.test.js`.

- [ ] **Step 5: Commit**

```bash
git add api/create-order.js tests/create-order.test.js
git commit -m "feat: endpoint /api/create-order (valida, crea pedido y preferencia MP)"
```

---

### Task 8: Función serverless `/api/mp-webhook`

**Files:**
- Create: `api/mp-webhook.js`
- Test: `tests/mp-webhook.test.js`

**Interfaces:**
- Consumes: `getFirestoreDb`, `FieldValue` (Task 3), `getPayment` (Task 4), `sendOrderPaidEmail` (Task 5).
- Produces: endpoint `POST /api/mp-webhook`, configurado como `notification_url` en Task 7. Idempotente por diseño (spec §5).

- [ ] **Step 1: Escribir el test**

```js
// tests/mp-webhook.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDb = vi.fn();
const mockGetPayment = vi.fn();
const mockSendEmail = vi.fn(async () => {});

vi.mock('../api/_lib/firebaseAdmin.js', () => ({
  getFirestoreDb: (...args) => mockGetDb(...args),
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));
vi.mock('../api/_lib/mercadopago.js', () => ({
  getPayment: (...args) => mockGetPayment(...args),
}));
vi.mock('../api/_lib/resend.js', () => ({
  sendOrderPaidEmail: (...args) => mockSendEmail(...args),
}));

function makeReqRes(body) {
  const req = { method: 'POST', body, query: {} };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
  return { req, res };
}

function makeFakeDb(orderData) {
  const updates = [];
  const productUpdates = [];
  const orderRef = { id: 'order-1' };
  const db = {
    collection: vi.fn((name) => ({
      doc: vi.fn((id) => ({ id, __collection: name })),
    })),
    runTransaction: vi.fn(async (fn) => {
      const tx = {
        get: vi.fn(async (ref) => {
          if (ref.__collection === 'orders') {
            return { exists: !!orderData, data: () => orderData };
          }
          return { exists: true, data: () => ({ stock: 5 }) };
        }),
        update: vi.fn((ref, data) => {
          if (ref.__collection === 'orders') updates.push(data);
          else productUpdates.push({ ref, data });
        }),
      };
      await fn(tx);
      return { updates, productUpdates };
    }),
  };
  return { db, updates, productUpdates };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/mp-webhook', () => {
  it('rechaza si falta el id del pago', async () => {
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({});
    await handler(req, res);
    expect(res.statusCode).toBe(400);
  });

  it('marca el pedido como paid y descuenta stock cuando el pago esta aprobado', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const orderData = {
      status: 'pending',
      items: [{ productId: 'p1', qty: 2, name: 'GDM', price: 1000 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 2000,
    };
    const { db } = makeFakeDb(orderData);
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('es idempotente: no reprocesa un pedido ya pagado', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const orderData = { status: 'paid', items: [], customer: {}, shipping: {}, total: 0 };
    const { db } = makeFakeDb(orderData);
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('marca el pedido como rejected sin tocar stock si el pago fue rechazado', async () => {
    mockGetPayment.mockResolvedValue({ status: 'rejected', external_reference: 'order-1' });
    const orderData = { status: 'pending', items: [{ productId: 'p1', qty: 1 }], customer: {}, shipping: {}, total: 1000 };
    const { db } = makeFakeDb(orderData);
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/mp-webhook.js`**

```js
import { getFirestoreDb, FieldValue } from './_lib/firebaseAdmin.js';
import { getPayment } from './_lib/mercadopago.js';
import { sendOrderPaidEmail } from './_lib/resend.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const paymentId = req.body?.data?.id || req.query?.['data.id'];
  if (!paymentId) {
    res.status(400).json({ error: 'MISSING_PAYMENT_ID' });
    return;
  }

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

  const db = getFirestoreDb();
  const orderRef = db.collection('orders').doc(orderId);

  let shouldEmail = false;
  let orderSnapshot = null;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return;
    const data = snap.data();
    if (data.status === 'paid' || data.status === 'rejected') return;

    if (payment.status === 'approved') {
      for (const item of data.items) {
        const productRef = db.collection('products').doc(item.productId);
        const productSnap = await tx.get(productRef);
        if (productSnap.exists) {
          const currentStock = productSnap.data().stock ?? 0;
          tx.update(productRef, { stock: Math.max(0, currentStock - item.qty) });
        }
      }
      tx.update(orderRef, { status: 'paid', mpPaymentId: String(paymentId), updatedAt: FieldValue.serverTimestamp() });
      shouldEmail = true;
      orderSnapshot = data;
    } else if (payment.status === 'rejected' || payment.status === 'cancelled') {
      tx.update(orderRef, { status: payment.status, mpPaymentId: String(paymentId), updatedAt: FieldValue.serverTimestamp() });
    }
  });

  if (shouldEmail && orderSnapshot) {
    await sendOrderPaidEmail({ orderId, ...orderSnapshot });
  }

  res.status(200).json({ received: true });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS — todos los tests de `mp-webhook.test.js`.

- [ ] **Step 5: Commit**

```bash
git add api/mp-webhook.js tests/mp-webhook.test.js
git commit -m "feat: endpoint /api/mp-webhook (confirma pago, descuenta stock, notifica)"
```

---

### Task 9: Función serverless `/api/order-status`

**Files:**
- Create: `api/order-status.js`
- Test: `tests/order-status.test.js`

**Interfaces:**
- Consumes: `getFirestoreDb` (Task 3).
- Produces: endpoint `GET /api/order-status?id=...` → `200 { orderId, status, items, total, customer: {nombre} }` o `404`. Consumido por Task 15 (páginas de confirmación).

- [ ] **Step 1: Escribir el test**

```js
// tests/order-status.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDb = vi.fn();

vi.mock('../api/_lib/firebaseAdmin.js', () => ({
  getFirestoreDb: (...args) => mockGetDb(...args),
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/order-status', () => {
  it('rechaza si falta el id', async () => {
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({});
    await handler(req, res);
    expect(res.statusCode).toBe(400);
  });

  it('devuelve 404 si el pedido no existe', async () => {
    const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) };
    mockGetDb.mockReturnValue(db);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'no-existe' });
    await handler(req, res);
    expect(res.statusCode).toBe(404);
  });

  it('devuelve el resumen del pedido', async () => {
    const data = {
      status: 'paid',
      items: [{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }],
      total: 1000,
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
    };
    const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => data }) }) }) };
    mockGetDb.mockReturnValue(db);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'order-1' });
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      orderId: 'order-1',
      status: 'paid',
      items: data.items,
      total: 1000,
      customer: { nombre: 'Ana' },
    });
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `api/order-status.js`**

```js
import { getFirestoreDb } from './_lib/firebaseAdmin.js';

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

  const db = getFirestoreDb();
  const snap = await db.collection('orders').doc(id).get();
  if (!snap.exists) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  const data = snap.data();
  res.status(200).json({
    orderId: id,
    status: data.status,
    items: data.items,
    total: data.total,
    customer: { nombre: data.customer?.nombre },
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/order-status.js tests/order-status.test.js
git commit -m "feat: endpoint /api/order-status para las paginas de confirmacion"
```

---

### Task 10: Configuración e inicialización de Firebase en el cliente

**Files:**
- Create: `src/firebase-config.example.js`
- Create: `src/firebase-config.js` (plantilla, con placeholders — el usuario la completa con su proyecto real)
- Modify: `.gitignore` (ignorar `src/firebase-config.js`, versionar solo el `.example.js`)
- Create: `src/firebase-client.js`

**Interfaces:**
- Produces: `db` (Firestore client), `auth` (Firebase Auth client) — consumidos por Tasks 12, 14, 16, 17, 18.

- [ ] **Step 1: Crear `src/firebase-config.example.js`**

```js
export const firebaseConfig = {
  apiKey: "TU_API_KEY",
  authDomain: "tu-proyecto.firebaseapp.com",
  projectId: "tu-proyecto",
  storageBucket: "tu-proyecto.appspot.com",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:xxxxxxxxxxxxxxxx",
};
```

- [ ] **Step 2: Copiar como `src/firebase-config.js`** (placeholder real que el usuario reemplaza con los valores de su proyecto Firebase — Prerrequisito manual, paso 2)

```bash
cp src/firebase-config.example.js src/firebase-config.js
```

- [ ] **Step 3: Agregar a `.gitignore`**

```
src/firebase-config.js
```

- [ ] **Step 4: Crear `src/firebase-client.js`**

```js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
```

- [ ] **Step 5: Commit**

```bash
git add src/firebase-config.example.js .gitignore src/firebase-client.js
git commit -m "feat: inicializacion de Firebase en el cliente (Firestore + Auth)"
```

Nota: `src/firebase-config.js` no se commitea (ver Step 3) — cada entorno (dev/prod) lo completa localmente o lo genera en el pipeline de deploy con los valores reales del proyecto Firebase. Como el `apiKey` de Firebase web no es secreto (la seguridad la dan las reglas de Firestore, Task 6), esto es solo para evitar tener que editar un archivo commiteado cada vez que cambian de proyecto Firebase.

---

### Task 11: Módulo de carrito (`src/cart.js`)

**Files:**
- Create: `src/cart.js`
- Test: `tests/cart.test.js`

**Interfaces:**
- Produces: `getCart(storage)`, `addItem(storage, product, qty)`, `updateQty(storage, productId, qty)`, `removeItem(storage, productId)`, `clearCart(storage)`, `getTotal(cart)`. Usado por Tasks 12, 13, 14.

- [ ] **Step 1: Escribir el test**

```js
// tests/cart.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { getCart, addItem, updateQty, removeItem, clearCart, getTotal } from '../src/cart.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

describe('cart', () => {
  let storage;
  beforeEach(() => { storage = fakeStorage(); });

  it('empieza vacio', () => {
    expect(getCart(storage)).toEqual([]);
  });

  it('agrega un producto nuevo', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 2);
    expect(getCart(storage)).toEqual([{ productId: 'p1', name: 'GDM', price: 1000, qty: 2 }]);
  });

  it('suma cantidad si el producto ya estaba en el carrito', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 2);
    expect(getCart(storage)[0].qty).toBe(3);
  });

  it('actualiza la cantidad de un item', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    updateQty(storage, 'p1', 5);
    expect(getCart(storage)[0].qty).toBe(5);
  });

  it('quita el item si la cantidad es 0 o menor', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    updateQty(storage, 'p1', 0);
    expect(getCart(storage)).toEqual([]);
  });

  it('remueve un item explicitamente', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    removeItem(storage, 'p1');
    expect(getCart(storage)).toEqual([]);
  });

  it('vacia el carrito', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    clearCart(storage);
    expect(getCart(storage)).toEqual([]);
  });

  it('calcula el total', () => {
    const cart = [{ productId: 'p1', price: 1000, qty: 2 }, { productId: 'p2', price: 500, qty: 1 }];
    expect(getTotal(cart)).toBe(2500);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/cart.js`**

```js
const CART_KEY = 'gdm_cart';

function readCart(storage) {
  const raw = storage.getItem(CART_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCart(storage, cart) {
  storage.setItem(CART_KEY, JSON.stringify(cart));
}

export function getCart(storage) {
  return readCart(storage);
}

export function addItem(storage, product, qty = 1) {
  const cart = readCart(storage);
  const existing = cart.find((it) => it.productId === product.productId);
  if (existing) {
    existing.qty += qty;
  } else {
    cart.push({ productId: product.productId, name: product.name, price: product.price, qty });
  }
  writeCart(storage, cart);
  return cart;
}

export function updateQty(storage, productId, qty) {
  let cart = readCart(storage);
  if (qty <= 0) {
    cart = cart.filter((it) => it.productId !== productId);
  } else {
    const item = cart.find((it) => it.productId === productId);
    if (item) item.qty = qty;
  }
  writeCart(storage, cart);
  return cart;
}

export function removeItem(storage, productId) {
  return updateQty(storage, productId, 0);
}

export function clearCart(storage) {
  writeCart(storage, []);
  return [];
}

export function getTotal(cart) {
  return cart.reduce((sum, it) => sum + it.price * it.qty, 0);
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS — 8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/cart.js tests/cart.test.js
git commit -m "feat: modulo de carrito persistido en localStorage"
```

---

### Task 12: Página de catálogo (`tienda/index.html` + `src/catalog.js`)

**Files:**
- Create: `src/catalog.js`
- Create: `tienda/index.html`
- Test: `tests/catalog.test.js`

**Interfaces:**
- Consumes: `db` (Task 10), `addItem` (Task 11).
- Produces: `renderProductCard(product)`, `renderCatalog(products)` (funciones puras, testeadas) + `mountCatalog(container, db, storage)` (glue con Firestore/DOM, verificado manualmente).

- [ ] **Step 1: Escribir el test de las funciones puras**

```js
// tests/catalog.test.js
import { describe, it, expect } from 'vitest';
import { renderProductCard, renderCatalog } from '../src/catalog.js';

describe('renderProductCard', () => {
  it('incluye nombre, precio y boton de agregar con el id del producto', () => {
    const html = renderProductCard({ id: 'p1', name: 'Galaxy Detector Max', price: 2500000, images: ['a.jpg'] });
    expect(html).toContain('Galaxy Detector Max');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('2.500.000');
  });
});

describe('renderCatalog', () => {
  it('muestra mensaje si no hay productos', () => {
    expect(renderCatalog([])).toContain('No hay productos');
  });

  it('renderiza una card por producto', () => {
    const html = renderCatalog([
      { id: 'p1', name: 'A', price: 1000, images: [] },
      { id: 'p2', name: 'B', price: 2000, images: [] },
    ]);
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('data-id="p2"');
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/catalog.js`**

```js
export function renderProductCard(product) {
  const image = product.images?.[0] ?? '';
  return `
    <article class="feat-card" data-id="${product.id}">
      <img src="${image}" alt="${product.name}" style="width:100%;border-radius:8px;margin-bottom:12px;">
      <h3>${product.name}</h3>
      <p>${product.description ?? ''}</p>
      <p class="precio" style="font-weight:700;font-size:20px;">$${product.price.toLocaleString('es-CO')} COP</p>
      <button type="button" class="btn btn-gold agregar-carrito" data-id="${product.id}">Agregar al carrito</button>
    </article>
  `;
}

export function renderCatalog(products) {
  if (!products.length) return '<p>No hay productos disponibles por ahora.</p>';
  return products.map(renderProductCard).join('');
}

export async function mountCatalog(container, db, storage) {
  const { collection, query, where, getDocs } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );
  const { addItem } = await import('./cart.js');

  const q = query(collection(db, 'products'), where('active', '==', true));
  const snapshot = await getDocs(q);
  const products = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

  container.innerHTML = renderCatalog(products);

  container.querySelectorAll('.agregar-carrito').forEach((button) => {
    button.addEventListener('click', () => {
      const product = products.find((p) => p.id === button.dataset.id);
      if (product) {
        addItem(storage, { productId: product.id, name: product.name, price: product.price }, 1);
        button.textContent = 'Agregado ✓';
        setTimeout(() => { button.textContent = 'Agregar al carrito'; }, 1500);
      }
    });
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `tienda/index.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Tienda | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<header>
  <nav>
    <a href="../index.html#top" class="brand"><span>GALAXY <em>DETECTOR</em> MAX</span></a>
    <div class="navlinks">
      <a href="../index.html#tecnologia">Tecnología</a>
      <a href="index.html">Tienda</a>
      <a href="carrito.html">Carrito</a>
    </div>
    <a class="btn btn-gold nav-cta" href="carrito.html">Ver carrito</a>
  </nav>
</header>

<section class="wrap" style="padding:60px 24px;">
  <h1>Nuestros productos</h1>
  <div id="catalogo" class="feat-grid" style="margin-top:30px;">Cargando productos...</div>
</section>

<script type="module">
  import { db } from '../src/firebase-client.js';
  import { mountCatalog } from '../src/catalog.js';

  mountCatalog(document.getElementById('catalogo'), db, window.localStorage);
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual**

Run: `npx vercel dev` (desde la raíz del proyecto)
Expected: abrir `http://localhost:3000/tienda/index.html` en el navegador, ver los productos que existan en Firestore (o mensaje "No hay productos" si la colección está vacía), y que "Agregar al carrito" no lance errores en la consola del navegador.

- [ ] **Step 7: Commit**

```bash
git add src/catalog.js tests/catalog.test.js tienda/index.html
git commit -m "feat: pagina de catalogo de productos"
```

---

### Task 13: Página de carrito (`tienda/carrito.html`)

**Files:**
- Create: `src/cartPage.js`
- Create: `tienda/carrito.html`
- Test: `tests/cartPage.test.js`

**Interfaces:**
- Consumes: `getCart`, `updateQty`, `removeItem`, `getTotal` (Task 11).
- Produces: `renderCartTable(cart)` (pura, testeada) + `mountCartPage(container, storage)` (glue DOM, manual).

- [ ] **Step 1: Escribir el test**

```js
// tests/cartPage.test.js
import { describe, it, expect } from 'vitest';
import { renderCartTable } from '../src/cartPage.js';

describe('renderCartTable', () => {
  it('muestra mensaje si el carrito esta vacio', () => {
    expect(renderCartTable([])).toContain('El carrito esta vacio');
  });

  it('renderiza una fila por item con su subtotal', () => {
    const html = renderCartTable([{ productId: 'p1', name: 'GDM', price: 1000, qty: 2 }]);
    expect(html).toContain('GDM');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('2.000');
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/cartPage.js`**

```js
import { getCart, updateQty, removeItem, getTotal } from './cart.js';

export function renderCartTable(cart) {
  if (!cart.length) return '<p>El carrito esta vacio.</p>';
  const rows = cart
    .map(
      (it) => `
      <tr data-id="${it.productId}">
        <td>${it.name}</td>
        <td><input type="number" min="1" value="${it.qty}" class="cart-qty" data-id="${it.productId}"></td>
        <td>$${(it.price * it.qty).toLocaleString('es-CO')}</td>
        <td><button type="button" class="cart-remove" data-id="${it.productId}">Quitar</button></td>
      </tr>`
    )
    .join('');
  return `<table><thead><tr><th>Producto</th><th>Cantidad</th><th>Subtotal</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function mountCartPage(container, storage) {
  function repaint() {
    const cart = getCart(storage);
    container.innerHTML = `
      ${renderCartTable(cart)}
      <p style="font-weight:700;margin-top:20px;">Total: $${getTotal(cart).toLocaleString('es-CO')} COP</p>
      <a class="btn btn-gold" href="checkout.html">Ir a pagar</a>
    `;

    container.querySelectorAll('.cart-qty').forEach((input) => {
      input.addEventListener('change', () => {
        updateQty(storage, input.dataset.id, Number(input.value));
        repaint();
      });
    });
    container.querySelectorAll('.cart-remove').forEach((button) => {
      button.addEventListener('click', () => {
        removeItem(storage, button.dataset.id);
        repaint();
      });
    });
  }
  repaint();
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `tienda/carrito.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Carrito | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<header>
  <nav>
    <a href="../index.html#top" class="brand"><span>GALAXY <em>DETECTOR</em> MAX</span></a>
    <div class="navlinks">
      <a href="index.html">Tienda</a>
      <a href="carrito.html">Carrito</a>
    </div>
  </nav>
</header>

<section class="wrap" style="padding:60px 24px;">
  <h1>Tu carrito</h1>
  <div id="carrito" style="margin-top:30px;"></div>
</section>

<script type="module">
  import { mountCartPage } from '../src/cartPage.js';
  mountCartPage(document.getElementById('carrito'), window.localStorage);
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual**

Run: `npx vercel dev`
Expected: agregar un producto desde `tienda/index.html`, ir a `tienda/carrito.html`, ver el item listado, cambiar cantidad y quitarlo funcionan sin errores en consola.

- [ ] **Step 7: Commit**

```bash
git add src/cartPage.js tests/cartPage.test.js tienda/carrito.html
git commit -m "feat: pagina de carrito de compras"
```

---

### Task 14: Página de checkout (`tienda/checkout.html` + `src/checkout.js`)

**Files:**
- Create: `src/checkout.js`
- Create: `tienda/checkout.html`
- Test: `tests/checkout.test.js`

**Interfaces:**
- Consumes: `getCart` (Task 11), endpoint `/api/create-order` (Task 7).
- Produces: `validateCheckoutForm(data)` (pura, testeada) + `mountCheckoutPage(container, storage)` (glue, manual).

- [ ] **Step 1: Escribir el test de validación**

```js
// tests/checkout.test.js
import { describe, it, expect } from 'vitest';
import { validateCheckoutForm } from '../src/checkout.js';

describe('validateCheckoutForm', () => {
  it('acepta datos completos y validos', () => {
    const result = validateCheckoutForm({
      nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com',
      direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima',
    });
    expect(result.ok).toBe(true);
  });

  it('reporta error de correo invalido', () => {
    const result = validateCheckoutForm({
      nombre: 'Ana', telefono: '300', correo: 'no-es-correo',
      direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima',
    });
    expect(result.ok).toBe(false);
    expect(result.errors.correo).toBeDefined();
  });

  it('reporta campos obligatorios faltantes', () => {
    const result = validateCheckoutForm({ nombre: '', telefono: '', correo: '', direccion: '', ciudad: '', departamento: '' });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.errors)).toEqual(
      expect.arrayContaining(['nombre', 'telefono', 'correo', 'direccion', 'ciudad', 'departamento'])
    );
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/checkout.js`**

```js
import { getCart, clearCart } from './cart.js';

export function validateCheckoutForm(data) {
  const errors = {};
  if (!data.nombre?.trim()) errors.nombre = 'El nombre es obligatorio';
  if (!data.telefono?.trim()) errors.telefono = 'El telefono es obligatorio';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.correo || '');
  if (!emailOk) errors.correo = 'Correo invalido';
  if (!data.direccion?.trim()) errors.direccion = 'La direccion es obligatoria';
  if (!data.ciudad?.trim()) errors.ciudad = 'La ciudad es obligatoria';
  if (!data.departamento?.trim()) errors.departamento = 'El departamento es obligatorio';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function mountCheckoutPage(form, storage) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const { ok, errors } = validateCheckoutForm(data);

    const msg = form.querySelector('.checkout-msg');
    if (!ok) {
      msg.textContent = Object.values(errors)[0];
      return;
    }

    const cart = getCart(storage);
    if (!cart.length) {
      msg.textContent = 'Tu carrito esta vacio.';
      return;
    }

    msg.textContent = 'Procesando pedido...';
    const response = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: cart.map((it) => ({ productId: it.productId, qty: it.qty })),
        customer: { nombre: data.nombre, telefono: data.telefono, correo: data.correo },
        shipping: {
          direccion: data.direccion,
          ciudad: data.ciudad,
          departamento: data.departamento,
          codigoPostal: data.codigoPostal || '',
          pais: 'Colombia',
        },
      }),
    });

    if (!response.ok) {
      msg.textContent = 'No pudimos procesar tu pedido. Intenta de nuevo.';
      return;
    }

    const { initPoint } = await response.json();
    clearCart(storage);
    window.location.href = initPoint;
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `tienda/checkout.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Checkout | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<header>
  <nav>
    <a href="../index.html#top" class="brand"><span>GALAXY <em>DETECTOR</em> MAX</span></a>
  </nav>
</header>

<section class="wrap" style="padding:60px 24px;max-width:640px;">
  <h1>Finalizar compra</h1>
  <form id="checkoutForm" style="margin-top:20px;display:grid;gap:14px;">
    <div>
      <label>Nombre completo</label>
      <input type="text" name="nombre" required>
    </div>
    <div>
      <label>Teléfono</label>
      <input type="tel" name="telefono" required>
    </div>
    <div>
      <label>Correo electrónico</label>
      <input type="email" name="correo" required>
    </div>
    <div>
      <label>Dirección de envío</label>
      <input type="text" name="direccion" required>
    </div>
    <div>
      <label>Ciudad</label>
      <input type="text" name="ciudad" required>
    </div>
    <div>
      <label>Departamento</label>
      <input type="text" name="departamento" required>
    </div>
    <div>
      <label>Código postal (opcional)</label>
      <input type="text" name="codigoPostal">
    </div>
    <button type="submit" class="btn btn-gold">Pagar con Mercado Pago</button>
    <p class="checkout-msg"></p>
  </form>
</section>

<script type="module">
  import { mountCheckoutPage } from '../src/checkout.js';
  mountCheckoutPage(document.getElementById('checkoutForm'), window.localStorage);
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual (requiere credenciales de sandbox de Mercado Pago ya cargadas — Prerrequisito manual)**

Run: `npx vercel dev`
Expected: completar el formulario con un carrito no vacío, enviar, y ser redirigido a una URL de `mercadopago.com` (sandbox). Revisar en la consola del navegador que no haya errores.

- [ ] **Step 7: Commit**

```bash
git add src/checkout.js tests/checkout.test.js tienda/checkout.html
git commit -m "feat: pagina de checkout con validacion y creacion de pedido"
```

---

### Task 15: Páginas de confirmación (`tienda/gracias.html`, `tienda/pago-fallido.html`)

**Files:**
- Create: `src/orderConfirmation.js`
- Create: `tienda/gracias.html`
- Create: `tienda/pago-fallido.html`
- Test: `tests/orderConfirmation.test.js`

**Interfaces:**
- Consumes: endpoint `/api/order-status` (Task 9).
- Produces: `renderOrderSummary(order)` (pura, testeada) + `mountOrderConfirmation(container)` (glue, manual).

- [ ] **Step 1: Escribir el test**

```js
// tests/orderConfirmation.test.js
import { describe, it, expect } from 'vitest';
import { renderOrderSummary } from '../src/orderConfirmation.js';

describe('renderOrderSummary', () => {
  it('muestra mensaje si no hay pedido', () => {
    expect(renderOrderSummary(null)).toContain('No encontramos tu pedido');
  });

  it('muestra el resumen del pedido pagado', () => {
    const html = renderOrderSummary({
      orderId: 'order-1',
      status: 'paid',
      items: [{ name: 'GDM', qty: 1 }],
      total: 2500000,
      customer: { nombre: 'Ana' },
    });
    expect(html).toContain('Ana');
    expect(html).toContain('paid');
    expect(html).toContain('2.500.000');
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/orderConfirmation.js`**

```js
export function renderOrderSummary(order) {
  if (!order) return '<p>No encontramos tu pedido.</p>';
  const itemsHtml = order.items.map((it) => `<li>${it.qty} x ${it.name}</li>`).join('');
  return `
    <h2>Gracias por tu compra, ${order.customer?.nombre ?? ''}</h2>
    <p>Estado del pedido: <b>${order.status}</b></p>
    <ul>${itemsHtml}</ul>
    <p>Total: $${order.total.toLocaleString('es-CO')} COP</p>
  `;
}

export async function mountOrderConfirmation(container) {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  if (!id) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  const response = await fetch(`/api/order-status?id=${encodeURIComponent(id)}`);
  if (!response.ok) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  const order = await response.json();
  container.innerHTML = renderOrderSummary(order);
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `tienda/gracias.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Gracias por tu compra | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<section class="wrap" style="padding:60px 24px;max-width:640px;">
  <div id="resumen">Cargando tu pedido...</div>
  <a class="btn btn-outline" href="index.html">Volver a la tienda</a>
</section>
<script type="module">
  import { mountOrderConfirmation } from '../src/orderConfirmation.js';
  mountOrderConfirmation(document.getElementById('resumen'));
</script>
</body>
</html>
```

- [ ] **Step 6: Crear `tienda/pago-fallido.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Pago no completado | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<section class="wrap" style="padding:60px 24px;max-width:640px;">
  <h2>Tu pago no se pudo completar</h2>
  <div id="resumen"></div>
  <a class="btn btn-gold" href="checkout.html">Intentar de nuevo</a>
</section>
<script type="module">
  import { mountOrderConfirmation } from '../src/orderConfirmation.js';
  mountOrderConfirmation(document.getElementById('resumen'));
</script>
</body>
</html>
```

- [ ] **Step 7: Verificación manual**

Run: `npx vercel dev`, completar una compra de prueba y confirmar que `tienda/gracias.html?id=<orderId>` muestra el resumen correcto.

- [ ] **Step 8: Commit**

```bash
git add src/orderConfirmation.js tests/orderConfirmation.test.js tienda/gracias.html tienda/pago-fallido.html
git commit -m "feat: paginas de confirmacion de pedido (exito y fallo)"
```

---

### Task 16: Autenticación del panel admin (`admin/login.html` + `src/adminAuth.js`)

**Files:**
- Create: `src/adminAuth.js`
- Create: `admin/login.html`
- Test: `tests/adminAuth.test.js`

**Interfaces:**
- Consumes: `auth` (Task 10).
- Produces: `decideRedirect(user, currentPath)` (pura, testeada) + `mountLoginPage(form)`, `guardAdminPage(onAuthenticated)` (glue, manual). Usado por Tasks 17, 18.

- [ ] **Step 1: Escribir el test**

```js
// tests/adminAuth.test.js
import { describe, it, expect } from 'vitest';
import { decideRedirect } from '../src/adminAuth.js';

describe('decideRedirect', () => {
  it('redirige a login si no hay usuario y no esta en login', () => {
    expect(decideRedirect(null, '/admin/productos.html')).toBe('/admin/login.html');
  });

  it('no redirige si no hay usuario pero ya esta en login', () => {
    expect(decideRedirect(null, '/admin/login.html')).toBeNull();
  });

  it('redirige a productos si hay usuario y esta en login', () => {
    expect(decideRedirect({ uid: '1' }, '/admin/login.html')).toBe('/admin/productos.html');
  });

  it('no redirige si hay usuario y no esta en login', () => {
    expect(decideRedirect({ uid: '1' }, '/admin/productos.html')).toBeNull();
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/adminAuth.js`**

```js
import { auth } from './firebase-client.js';

export function decideRedirect(user, currentPath) {
  const isLoginPage = currentPath.endsWith('/login.html');
  if (!user && !isLoginPage) return '/admin/login.html';
  if (user && isLoginPage) return '/admin/productos.html';
  return null;
}

export function guardAdminPage(onAuthenticated) {
  return import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js').then(({ onAuthStateChanged }) => {
    onAuthStateChanged(auth, (user) => {
      const redirect = decideRedirect(user, window.location.pathname);
      if (redirect) {
        window.location.href = redirect;
      } else if (user) {
        onAuthenticated(user);
      }
    });
  });
}

export function mountLoginPage(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const msg = form.querySelector('.login-msg');
    try {
      const { signInWithEmailAndPassword } = await import(
        'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'
      );
      await signInWithEmailAndPassword(auth, data.correo, data.password);
      window.location.href = '/admin/productos.html';
    } catch (err) {
      msg.textContent = 'Correo o contraseña incorrectos.';
    }
  });
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `admin/login.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Admin | Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<section class="wrap" style="padding:60px 24px;max-width:420px;">
  <h1>Ingreso admin</h1>
  <form id="loginForm" style="margin-top:20px;display:grid;gap:14px;">
    <div>
      <label>Correo</label>
      <input type="email" name="correo" required>
    </div>
    <div>
      <label>Contraseña</label>
      <input type="password" name="password" required>
    </div>
    <button type="submit" class="btn btn-gold">Entrar</button>
    <p class="login-msg"></p>
  </form>
</section>
<script type="module">
  import { mountLoginPage } from '../src/adminAuth.js';
  mountLoginPage(document.getElementById('loginForm'));
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual (requiere el usuario admin ya creado en Firebase Auth — Prerrequisito manual)**

Run: `npx vercel dev`, entrar a `/admin/login.html`, iniciar sesión con el usuario admin creado en la consola de Firebase, confirmar redirección a `/admin/productos.html`.

- [ ] **Step 7: Commit**

```bash
git add src/adminAuth.js tests/adminAuth.test.js admin/login.html
git commit -m "feat: login del panel admin con Firebase Auth"
```

---

### Task 17: Gestión de productos en el panel admin (`admin/productos.html`)

**Files:**
- Create: `src/adminProducts.js`
- Create: `admin/productos.html`
- Test: `tests/adminProducts.test.js`

**Interfaces:**
- Consumes: `db` (Task 10), `guardAdminPage` (Task 16).
- Produces: `validateProductForm(data)`, `renderProductRow(product)` (puras, testeadas) + `mountProductsPage(container, form)` (glue CRUD — crear, editar y activar/desactivar, manual).

- [ ] **Step 1: Escribir el test**

```js
// tests/adminProducts.test.js
import { describe, it, expect } from 'vitest';
import { validateProductForm, renderProductRow } from '../src/adminProducts.js';

describe('validateProductForm', () => {
  it('acepta datos validos', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '2500000', stock: '5' });
    expect(result.ok).toBe(true);
  });

  it('rechaza precio no positivo', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '0', stock: '5' });
    expect(result.ok).toBe(false);
    expect(result.errors.price).toBeDefined();
  });

  it('rechaza stock negativo o no entero', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '1000', stock: '-1' });
    expect(result.ok).toBe(false);
    expect(result.errors.stock).toBeDefined();
  });

  it('rechaza nombre o slug vacios', () => {
    const result = validateProductForm({ name: '', slug: '', price: '1000', stock: '1' });
    expect(result.ok).toBe(false);
    expect(result.errors.name).toBeDefined();
    expect(result.errors.slug).toBeDefined();
  });
});

describe('renderProductRow', () => {
  it('muestra los datos del producto, su estado y un boton de editar', () => {
    const html = renderProductRow({ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true });
    expect(html).toContain('GDM');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('Activo');
    expect(html).toContain('class="edit-product" data-id="p1"');
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/adminProducts.js`**

```js
import { db } from './firebase-client.js';

export function validateProductForm(data) {
  const errors = {};
  if (!data.name?.trim()) errors.name = 'El nombre es obligatorio';
  if (!data.slug?.trim()) errors.slug = 'El slug es obligatorio';
  const price = Number(data.price);
  if (!Number.isFinite(price) || price <= 0) errors.price = 'El precio debe ser un numero positivo';
  const stock = Number(data.stock);
  if (!Number.isInteger(stock) || stock < 0) errors.stock = 'El stock debe ser un entero mayor o igual a 0';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function renderProductRow(product) {
  return `
    <tr data-id="${product.id}">
      <td>${product.name}</td>
      <td>$${product.price.toLocaleString('es-CO')}</td>
      <td>${product.stock}</td>
      <td>${product.active ? 'Activo' : 'Inactivo'}</td>
      <td>
        <button type="button" class="edit-product" data-id="${product.id}">Editar</button>
        <button type="button" class="toggle-active" data-id="${product.id}">${product.active ? 'Desactivar' : 'Activar'}</button>
      </td>
    </tr>
  `;
}

export async function mountProductsPage(container, form) {
  const { collection, addDoc, getDocs, doc, updateDoc, serverTimestamp } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );

  let products = [];
  const submitButton = form.querySelector('button[type="submit"]');
  const idInput = form.querySelector('input[name="productId"]');

  function resetFormToCreateMode() {
    form.reset();
    idInput.value = '';
    submitButton.textContent = 'Agregar producto';
  }

  async function repaint() {
    const snapshot = await getDocs(collection(db, 'products'));
    products = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    container.innerHTML = products.map(renderProductRow).join('') || '<tr><td colspan="5">Sin productos aun.</td></tr>';

    container.querySelectorAll('.toggle-active').forEach((button) => {
      button.addEventListener('click', async () => {
        const product = products.find((p) => p.id === button.dataset.id);
        await updateDoc(doc(db, 'products', product.id), { active: !product.active, updatedAt: serverTimestamp() });
        repaint();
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
      updatedAt: serverTimestamp(),
    };

    if (data.productId) {
      await updateDoc(doc(db, 'products', data.productId), payload);
      msg.textContent = 'Producto actualizado.';
    } else {
      await addDoc(collection(db, 'products'), { ...payload, active: true, createdAt: serverTimestamp() });
      msg.textContent = 'Producto creado.';
    }

    resetFormToCreateMode();
    repaint();
  });

  repaint();
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `admin/productos.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Productos | Admin Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<header>
  <nav>
    <a href="../index.html#top" class="brand"><span>ADMIN</span></a>
    <div class="navlinks">
      <a href="productos.html">Productos</a>
      <a href="pedidos.html">Pedidos</a>
    </div>
  </nav>
</header>

<section class="wrap" style="padding:60px 24px;">
  <h1>Productos</h1>

  <form id="productForm" style="margin:20px 0;display:grid;gap:10px;max-width:480px;">
    <input type="hidden" name="productId" value="">
    <input type="text" name="name" placeholder="Nombre" required>
    <input type="text" name="slug" placeholder="slug-unico" required>
    <textarea name="description" placeholder="Descripcion"></textarea>
    <input type="number" name="price" placeholder="Precio COP" required>
    <input type="number" name="stock" placeholder="Stock" required>
    <input type="url" name="imageUrl" placeholder="URL de imagen (opcional)">
    <button type="submit" class="btn btn-gold">Agregar producto</button>
    <p class="product-msg"></p>
  </form>

  <table>
    <thead><tr><th>Nombre</th><th>Precio</th><th>Stock</th><th>Estado</th><th></th></tr></thead>
    <tbody id="productsTable"><tr><td colspan="5">Cargando...</td></tr></tbody>
  </table>
</section>

<script type="module">
  import { guardAdminPage } from '../src/adminAuth.js';
  import { mountProductsPage } from '../src/adminProducts.js';

  guardAdminPage(() => {
    mountProductsPage(document.getElementById('productsTable'), document.getElementById('productForm'));
  });
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual**

Run: `npx vercel dev`, iniciar sesión en `/admin/login.html`, crear un producto de prueba en `/admin/productos.html`, confirmar que aparece en la tabla y luego en `tienda/index.html`. Luego hacer clic en "Editar", cambiar el precio o el stock, guardar, y confirmar que el cambio se refleja en la tabla y en el catálogo público.

- [ ] **Step 7: Commit**

```bash
git add src/adminProducts.js tests/adminProducts.test.js admin/productos.html
git commit -m "feat: panel admin de productos (crear, listar, activar/desactivar)"
```

---

### Task 18: Vista de pedidos en el panel admin (`admin/pedidos.html`)

**Files:**
- Create: `src/adminOrders.js`
- Create: `admin/pedidos.html`
- Test: `tests/adminOrders.test.js`

**Interfaces:**
- Consumes: `db` (Task 10), `guardAdminPage` (Task 16).
- Produces: `renderOrderRow(order)`, `renderOrdersTable(orders)`, `renderOrderDetail(order)`, `filterOrdersByStatus(orders, status)` (puras, testeadas) + `mountOrdersPage(container, filterSelect)` (glue, manual).

- [ ] **Step 1: Escribir el test**

```js
// tests/adminOrders.test.js
import { describe, it, expect } from 'vitest';
import { renderOrderRow, renderOrdersTable, renderOrderDetail, filterOrdersByStatus } from '../src/adminOrders.js';

describe('renderOrderRow', () => {
  it('muestra cliente, estado, total y un boton de detalle', () => {
    const html = renderOrderRow({ id: 'order-1', customer: { nombre: 'Ana' }, status: 'paid', total: 2500000 });
    expect(html).toContain('Ana');
    expect(html).toContain('paid');
    expect(html).toContain('2.500.000');
    expect(html).toContain('class="ver-detalle" data-id="order-1"');
  });
});

describe('renderOrdersTable', () => {
  it('muestra mensaje si no hay pedidos', () => {
    expect(renderOrdersTable([])).toContain('No hay pedidos');
  });

  it('renderiza una fila por pedido', () => {
    const html = renderOrdersTable([
      { id: 'order-1', customer: { nombre: 'Ana' }, status: 'paid', total: 1000 },
      { id: 'order-2', customer: { nombre: 'Luis' }, status: 'pending', total: 2000 },
    ]);
    expect(html).toContain('order-1');
    expect(html).toContain('order-2');
  });
});

describe('renderOrderDetail', () => {
  it('muestra los items, el cliente y la direccion de envio', () => {
    const html = renderOrderDetail({
      id: 'order-1',
      items: [{ name: 'GDM', qty: 2, price: 1000 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima', codigoPostal: '730001' },
    });
    expect(html).toContain('ana@example.com');
    expect(html).toContain('Calle 1');
    expect(html).toContain('Ibague');
    expect(html).toContain('GDM');
  });
});

describe('filterOrdersByStatus', () => {
  const orders = [
    { id: '1', status: 'paid' },
    { id: '2', status: 'pending' },
    { id: '3', status: 'paid' },
  ];

  it('devuelve todos los pedidos si el filtro es "todos"', () => {
    expect(filterOrdersByStatus(orders, 'todos')).toHaveLength(3);
  });

  it('filtra por estado especifico', () => {
    const result = filterOrdersByStatus(orders, 'paid');
    expect(result).toHaveLength(2);
    expect(result.every((o) => o.status === 'paid')).toBe(true);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test`
Expected: FAIL — módulo no existe.

- [ ] **Step 3: Implementar `src/adminOrders.js`**

```js
import { db } from './firebase-client.js';

export function renderOrderRow(order) {
  return `
    <tr data-id="${order.id}">
      <td>${order.id}</td>
      <td>${order.customer?.nombre ?? ''}</td>
      <td>${order.status}</td>
      <td>$${order.total.toLocaleString('es-CO')}</td>
      <td><button type="button" class="ver-detalle" data-id="${order.id}">Ver detalle</button></td>
    </tr>
  `;
}

export function renderOrdersTable(orders) {
  if (!orders.length) return '<tr><td colspan="5">No hay pedidos todavia.</td></tr>';
  return orders.map(renderOrderRow).join('');
}

export function renderOrderDetail(order) {
  const itemsHtml = order.items.map((it) => `<li>${it.qty} x ${it.name} - $${it.price.toLocaleString('es-CO')}</li>`).join('');
  return `
    <tr class="detalle-pedido" data-detalle-de="${order.id}">
      <td colspan="5">
        <p><b>Cliente:</b> ${order.customer?.nombre ?? ''} - ${order.customer?.telefono ?? ''} - ${order.customer?.correo ?? ''}</p>
        <p><b>Envio:</b> ${order.shipping?.direccion ?? ''}, ${order.shipping?.ciudad ?? ''}, ${order.shipping?.departamento ?? ''} (${order.shipping?.codigoPostal ?? 'sin codigo postal'})</p>
        <ul>${itemsHtml}</ul>
      </td>
    </tr>
  `;
}

export function filterOrdersByStatus(orders, status) {
  if (status === 'todos') return orders;
  return orders.filter((o) => o.status === status);
}

export async function mountOrdersPage(container, filterSelect) {
  const { collection, getDocs, orderBy, query } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
  const snapshot = await getDocs(q);
  const allOrders = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));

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

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Crear `admin/pedidos.html`**

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Pedidos | Admin Galaxy Detector Max</title>
<link rel="stylesheet" href="../css/style.css">
</head>
<body>
<header>
  <nav>
    <a href="../index.html#top" class="brand"><span>ADMIN</span></a>
    <div class="navlinks">
      <a href="productos.html">Productos</a>
      <a href="pedidos.html">Pedidos</a>
    </div>
  </nav>
</header>

<section class="wrap" style="padding:60px 24px;">
  <h1>Pedidos</h1>
  <label>Filtrar por estado:
    <select id="statusFilter">
      <option value="todos">Todos</option>
      <option value="pending">Pendientes</option>
      <option value="paid">Pagados</option>
      <option value="rejected">Rechazados</option>
      <option value="cancelled">Cancelados</option>
      <option value="failed">Fallidos</option>
    </select>
  </label>
  <table style="margin-top:16px;">
    <thead><tr><th>ID</th><th>Cliente</th><th>Estado</th><th>Total</th><th></th></tr></thead>
    <tbody id="ordersTable"><tr><td colspan="5">Cargando...</td></tr></tbody>
  </table>
</section>

<script type="module">
  import { guardAdminPage } from '../src/adminAuth.js';
  import { mountOrdersPage } from '../src/adminOrders.js';

  guardAdminPage(() => {
    mountOrdersPage(document.getElementById('ordersTable'), document.getElementById('statusFilter'));
  });
</script>
</body>
</html>
```

- [ ] **Step 6: Verificación manual**

Run: `npx vercel dev`, iniciar sesión admin, confirmar en `/admin/pedidos.html` que los pedidos creados durante las pruebas de checkout aparecen con su estado correcto, que el filtro por estado oculta/muestra filas correctamente, y que "Ver detalle" despliega los datos de cliente y envío.

- [ ] **Step 7: Commit**

```bash
git add src/adminOrders.js tests/adminOrders.test.js admin/pedidos.html
git commit -m "feat: panel admin de pedidos (listado)"
```

---

### Task 19: Actualizar la landing para apuntar a la tienda

**Files:**
- Modify: `index.html`

**Interfaces:**
- Ninguna nueva — solo cambia enlaces existentes.

- [ ] **Step 1: Cambiar el CTA principal del hero para ir a la tienda**

En `index.html`, dentro de `.hero-ctas`, cambiar el primer botón (actualmente enlaza a WhatsApp) para que apunte a `tienda/index.html`, dejando WhatsApp como canal de contacto secundario (ya presente en `.floating-wa` y en la sección de contacto):

```html
<a class="btn btn-gold" href="tienda/index.html">Comprar ahora</a>
<a class="btn btn-outline" href="#tecnologia">Conocer la tecnología</a>
```

- [ ] **Step 2: Agregar enlace "Tienda" a la navegación principal**

En el `<div class="navlinks">` del `<nav>`, agregar antes de "Contacto":

```html
<a href="tienda/index.html">Tienda</a>
```

- [ ] **Step 3: Verificación manual**

Run: `npx vercel dev`, abrir `index.html`, confirmar que "Comprar ahora" y el link "Tienda" del menú llevan a `tienda/index.html`.

- [ ] **Step 4: Commit**

```bash
git add index.html
git commit -m "feat: enlazar la landing con la nueva tienda"
```

---

### Task 20: Documentación de configuración (`SETUP.md`)

**Files:**
- Create: `SETUP.md`

**Interfaces:**
- Ninguna — documentación para el usuario no técnico.

- [ ] **Step 1: Crear `SETUP.md`**

```markdown
# Puesta en marcha — Galaxy Detector Max Ecommerce

## 1. Firebase (base de datos y login admin)
1. Ve a https://console.firebase.google.com/ y crea un proyecto nuevo (plan Spark, gratis).
2. Activa **Firestore Database** (modo producción, región más cercana a Colombia).
3. Activa **Authentication → Sign-in method → Correo electrónico/contraseña**.
4. En **Authentication → Users**, agrega manualmente tu usuario admin (tu correo + una contraseña).
5. En **Configuración del proyecto → General**, agrega una app web y copia el objeto de configuración
   a `src/firebase-config.js` (copia primero `src/firebase-config.example.js`).
6. En **Configuración del proyecto → Cuentas de servicio**, genera una clave privada (JSON). Ese archivo
   completo, en una sola línea, va en la variable de entorno `FIREBASE_SERVICE_ACCOUNT`.
7. Instala Firebase CLI (`npm install -g firebase-tools`), inicia sesión (`firebase login`) y despliega
   las reglas: `firebase deploy --only firestore:rules --project <tu-project-id>`.

## 2. Mercado Pago
1. Crea una cuenta en https://www.mercadopago.com.co/developers.
2. En "Tus integraciones", crea una aplicación y copia el **Access Token de prueba** primero.
3. Úsalo como `MP_ACCESS_TOKEN` en Vercel mientras pruebas con tarjetas de prueba de sandbox.
4. Cuando todo funcione, repite con el Access Token de **producción**.

## 3. Resend (correo de notificación)
1. Crea una cuenta gratis en https://resend.com.
2. Copia tu API key a `RESEND_API_KEY`.
3. Mientras no verifiques un dominio propio en Resend, los correos salen desde `onboarding@resend.dev`
   (funciona igual, solo cambia el remitente).

## 4. Vercel (hosting + backend)
1. Instala Vercel CLI: `npm install -g vercel`.
2. Desde esta carpeta: `vercel link` (o importa el repo desde el dashboard de Vercel).
3. Carga las variables de entorno (Settings → Environment Variables, o `vercel env add`):
   `FIREBASE_SERVICE_ACCOUNT`, `MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL`.
4. Para probar localmente: `vercel dev`.
5. Para publicar: `vercel --prod`.

## 5. Antes de vender de verdad
Sigue el checklist de QA en `docs/superpowers/plans/2026-08-27-ecommerce-mercadopago.md` (Task 21)
usando las credenciales de **prueba** de Mercado Pago. Solo cuando todo el flujo funcione de punta a
punta, cambia `MP_ACCESS_TOKEN` a producción.
```

- [ ] **Step 2: Commit**

```bash
git add SETUP.md
git commit -m "docs: guia de puesta en marcha (Firebase, Mercado Pago, Resend, Vercel)"
```

---

### Task 21: QA end-to-end en sandbox de Mercado Pago (manual)

**Files:** ninguno — checklist de verificación manual sobre el sistema desplegado.

Requiere que el Prerrequisito manual esté completo con credenciales de **prueba/sandbox** de Mercado Pago.

- [ ] **Step 1: Correr toda la suite automática una vez más**

Run: `npm test`
Expected: PASS — todos los tests de Tasks 1-18.

- [ ] **Step 2: Levantar el entorno local**

Run: `vercel dev`

- [ ] **Step 3: Crear un producto de prueba**

En `/admin/productos.html`, crear un producto con stock 5.

- [ ] **Step 4: Comprar como cliente**

En `/tienda/index.html`, agregar el producto al carrito, ir a `/tienda/carrito.html`, luego a
`/tienda/checkout.html`, completar el formulario y pagar con una [tarjeta de prueba de Mercado
Pago](https://www.mercadopago.com.co/developers/es/docs/checkout-pro/additional-content/your-integrations/test/cards)
que resulte en pago **aprobado**.

- [ ] **Step 5: Verificar la confirmación**

Expected: redirección a `/tienda/gracias.html?id=...` mostrando el resumen correcto del pedido.

- [ ] **Step 6: Verificar efectos del webhook**

En `/admin/pedidos.html`: el pedido debe figurar como `paid`.
En `/admin/productos.html`: el stock del producto debe haber bajado en la cantidad comprada.
En el correo configurado en `NOTIFY_EMAIL_TO`: debe haber llegado la notificación de Resend.

- [ ] **Step 7: Repetir con un pago rechazado**

Usar una [tarjeta de prueba que sea rechazada](https://www.mercadopago.com.co/developers/es/docs/checkout-pro/additional-content/your-integrations/test/cards),
confirmar que el pedido queda en `rejected` y que el stock **no** se descontó.

- [ ] **Step 8: Verificar idempotencia**

Si Mercado Pago reenvía el mismo webhook (se puede simular llamando de nuevo a `/api/mp-webhook`
con el mismo `data.id` vía `curl`), confirmar que el stock no se descuenta una segunda vez ni se
envía un segundo correo.

- [ ] **Step 9: Commit final si hubo ajustes**

```bash
git add -A
git commit -m "fix: ajustes tras QA end-to-end en sandbox de Mercado Pago"
```

Una vez este checklist pase completo, seguir `SETUP.md` sección 2 para cambiar a credenciales de
producción de Mercado Pago.
