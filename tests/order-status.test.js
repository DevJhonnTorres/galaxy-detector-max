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
