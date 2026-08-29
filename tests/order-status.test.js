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

  // El recibo necesita contacto y envio. Quien tenga el uuid del pedido ve sus
  // propios datos: es un token de capacidad no adivinable, el mismo modelo que un
  // enlace de recibo enviado por correo.
  it('devuelve el pedido completo para el recibo', async () => {
    const row = {
      id: 'order-1',
      status: 'paid',
      items: [{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }],
      total: 1000,
      customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      created_at: '2026-08-29T10:00:00Z',
      tracking_carrier: null, tracking_number: null, tracking_url: null, shipped_at: null,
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
      customer: row.customer,
      shipping: row.shipping,
      createdAt: '2026-08-29T10:00:00Z',
      // Sin guia cargada no se inventa un bloque de seguimiento vacio.
      tracking: null,
    });
  });
});

describe('guia de envio', () => {
  it('devuelve el seguimiento cuando hay guia cargada', async () => {
    const row = {
      id: 'order-1', status: 'paid', items: [], total: 1000,
      customer: { nombre: 'Ana' }, shipping: {}, created_at: '2026-08-29T10:00:00Z',
      tracking_carrier: 'Servientrega', tracking_number: 'ABC123',
      tracking_url: 'https://servientrega.com/ABC123', shipped_at: '2026-08-30T10:00:00Z',
    };
    const { client } = makeSupabase({ data: row, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'order-1' });
    await handler(req, res);

    expect(res.body.tracking).toEqual({
      carrier: 'Servientrega',
      number: 'ABC123',
      url: 'https://servientrega.com/ABC123',
      shippedAt: '2026-08-30T10:00:00Z',
    });
  });

  it('no expone seguimiento si solo hay transportadora sin numero de guia', async () => {
    const row = {
      id: 'order-1', status: 'paid', items: [], total: 1000,
      customer: {}, shipping: {}, created_at: '2026-08-29T10:00:00Z',
      tracking_carrier: 'Servientrega', tracking_number: null, tracking_url: null, shipped_at: null,
    };
    const { client } = makeSupabase({ data: row, error: null });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const { default: handler } = await import('../api/order-status.js');
    const { req, res } = makeReqRes({ id: 'order-1' });
    await handler(req, res);

    expect(res.body.tracking).toBeNull();
  });
});
