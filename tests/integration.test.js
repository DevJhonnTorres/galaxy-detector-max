import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();
const mockCreateCheckoutSession = vi.fn(async () => ({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' }));
const mockBuildWebhookEvent = vi.fn();
const mockSendEmail = vi.fn(async () => {});
const mockSendReceipt = vi.fn(async () => {});

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));
vi.mock('../api/_lib/stripe.js', () => ({
  createCheckoutSession: (...args) => mockCreateCheckoutSession(...args),
  buildWebhookEvent: (...args) => mockBuildWebhookEvent(...args),
}));
vi.mock('../api/_lib/resend.js', () => ({
  sendOrderPaidEmail: (...args) => mockSendEmail(...args),
  sendCustomerReceiptEmail: (...args) => mockSendReceipt(...args),
}));

// El webhook de Stripe lee el cuerpo crudo del stream para verificar la firma, asi
// que la peticion falsa tiene que ser iterable, no un objeto ya parseado.
function makeWebhookReq(evento) {
  const cuerpo = Buffer.from(JSON.stringify(evento));
  mockBuildWebhookEvent.mockReturnValue(evento);
  return {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=firma-de-prueba' },
    async *[Symbol.asyncIterator]() { yield cuerpo; },
  };
}

function sesionPagada(orderId, paymentIntent = 'pi_1') {
  return {
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', payment_status: 'paid', payment_intent: paymentIntent, metadata: { orderId } } },
  };
}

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
// `confirm_order_payment` que respeta el mismo contrato que la funcion de Postgres
// (mismos `outcome`, misma guarda de stock, misma idempotencia).
function createFakeSupabase(initialProducts) {
  const store = {
    products: new Map(initialProducts.map((p) => [p.id, { ...p }])),
    orders: new Map(),
  };
  let orderSeq = 0;

  function queryBuilder(table) {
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
        select: () => queryBuilder(table),
        insert(row) {
          const id = table === 'orders' ? `order-${++orderSeq}` : row.id;
          const saved = { id, status: 'pending', ...row };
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
        store.orders.set(order.id, {
          ...order,
          status: params.p_status,
          payment_id: params.p_payment_id,
        });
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
      store.orders.set(order.id, { ...order, status: 'paid', payment_id: params.p_payment_id });

      return { data: { outcome: 'paid', order }, error: null };
    },
  };

  return { client, store };
}

const validCustomer = { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' };
const validShipping = { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SITE_URL = 'https://tienda.example';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_prueba';
});

describe('integracion create-order -> stripe-webhook', () => {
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
        customer: validCustomer,
        shipping: validShipping,
      },
    }, createRes);

    expect(createRes.statusCode).toBe(200);
    const { orderId } = createRes.body;
    expect(store.orders.get(orderId).status).toBe('pending');
    expect(store.orders.get(orderId).total).toBe(5300000);

    const { default: webhook } = await import('../api/stripe-webhook.js');
    const hookRes = makeRes();
    await webhook(makeWebhookReq(sesionPagada(orderId)), hookRes);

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
        customer: validCustomer,
        shipping: validShipping,
      },
    }, createRes);
    const { orderId } = createRes.body;

    const { default: webhook } = await import('../api/stripe-webhook.js');

    await webhook(makeWebhookReq(sesionPagada(orderId)), makeRes());
    await webhook(makeWebhookReq(sesionPagada(orderId)), makeRes());

    expect(store.products.get('p1').stock).toBe(3);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('el precio del cliente se ignora: el total sale de la base de datos', async () => {
    const { client, store } = createFakeSupabase([
      { id: 'p1', name: 'GDM', price: 2500000, stock: 5, active: true },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(client);

    const { default: createOrder } = await import('../api/create-order.js');
    const createRes = makeRes();
    await createOrder({
      method: 'POST',
      body: {
        items: [{ productId: 'p1', qty: 1, price: 1 }],
        customer: validCustomer,
        shipping: validShipping,
      },
    }, createRes);

    expect(store.orders.get(createRes.body.orderId).total).toBe(2500000);
  });
});
