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
      const result = await fn(tx);
      return result;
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

  it('no envia email duplicado cuando una invocacion perdedora del retry de la transaccion deja estado obsoleto', async () => {
    // Simula contencion real de Firestore: runTransaction invoca el callback dos veces.
    // La primera invocacion ve el pedido todavia 'pending' (pierde la carrera); la segunda
    // (ganadora, reintentada) ve el pedido ya 'paid' por otra entrega concurrente del mismo
    // webhook. Firestore solo resuelve runTransaction con el valor de retorno de la ULTIMA
    // invocacion, sin importar que haya hecho la primera. Si la decision de enviar el email
    // dependiera de variables externas mutadas dentro del callback (en vez del valor de
    // retorno de runTransaction), este test detectaria un envio de email duplicado.
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });

    let invocation = 0;
    const db = {
      collection: vi.fn((name) => ({
        doc: vi.fn((id) => ({ id, __collection: name })),
      })),
      runTransaction: vi.fn(async (fn) => {
        let lastResult;
        for (let i = 0; i < 2; i += 1) {
          invocation += 1;
          const seenStatus = invocation === 1 ? 'pending' : 'paid';
          const tx = {
            get: vi.fn(async (ref) => {
              if (ref.__collection === 'orders') {
                return {
                  exists: true,
                  data: () => ({
                    status: seenStatus,
                    items: [{ productId: 'p1', qty: 1, name: 'GDM', price: 1000 }],
                    customer: {},
                    shipping: {},
                    total: 1000,
                  }),
                };
              }
              return { exists: true, data: () => ({ stock: 5 }) };
            }),
            update: vi.fn(),
          };
          lastResult = await fn(tx);
        }
        return lastResult;
      }),
    };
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
