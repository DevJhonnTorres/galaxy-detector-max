// tests/create-order.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSupabaseAdmin = vi.fn();
const mockCreateCheckoutSession = vi.fn();

vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: (...args) => mockGetSupabaseAdmin(...args),
}));
vi.mock('../api/_lib/stripe.js', () => ({
  createCheckoutSession: (...args) => mockCreateCheckoutSession(...args),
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

  it('crea el pedido y la sesion de pago en el camino feliz', async () => {
    const { client, inserted, updates } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ orderId: 'order-1', checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    expect(inserted[0]).toMatchObject({ status: 'pending', total: 1000 });
    expect(updates[0]).toMatchObject({ checkout_session_id: 'cs_test_1' });
  });

  it('el total se calcula con el precio de la base, ignorando lo que mande el cliente', async () => {
    const { client, inserted } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 2500000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });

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

  it('marca el pedido como failed si Stripe falla', async () => {
    const { client, updates } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-2' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockRejectedValue(new Error('Stripe caido'));

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body.error).toBe('STRIPE_SESSION_FAILED');
    expect(updates[0]).toMatchObject({ status: 'failed' });
  });

  it('solo guarda los campos conocidos de cliente y envio, recortados a 200 caracteres', async () => {
    const { client, inserted } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-1' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });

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

describe('URL de retorno', () => {
  it('la deduce de la peticion cuando SITE_URL no esta configurado', async () => {
    delete process.env.SITE_URL;
    const { client } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-9' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    req.headers = { host: 'galaxy-detector-max.vercel.app', 'x-forwarded-proto': 'https' };
    await handler(req, res);

    const { successUrl, cancelUrl } = mockCreateCheckoutSession.mock.calls[0][0];
    expect(successUrl).toBe('https://galaxy-detector-max.vercel.app/tienda/gracias.html?id=order-9');
    expect(cancelUrl).toContain('https://galaxy-detector-max.vercel.app/tienda/pago-fallido.html');
  });

  it('SITE_URL manda cuando esta configurado', async () => {
    process.env.SITE_URL = 'https://galaxydetector.com/';
    const { client } = makeSupabase({
      productRows: [{ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true }],
      insertResult: { data: { id: 'order-9' }, error: null },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    mockCreateCheckoutSession.mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: validCustomer,
      shipping: validShipping,
    });
    req.headers = { host: 'otro.example' };
    await handler(req, res);

    // La barra final no se duplica.
    expect(mockCreateCheckoutSession.mock.calls[0][0].successUrl)
      .toBe('https://galaxydetector.com/tienda/gracias.html?id=order-9');
    delete process.env.SITE_URL;
  });
});
