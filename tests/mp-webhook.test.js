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

function makeFakeDb(orderData, stockById = {}) {
  const updates = [];
  const productUpdates = [];
  const db = {
    collection: vi.fn((name) => ({
      doc: vi.fn((id) => ({ id, __collection: name })),
    })),
    runTransaction: vi.fn(async (fn) => {
      // Replica la regla del SDK real: prohibido leer despues de escribir dentro
      // de la misma transaccion.
      let hasWritten = false;
      const tx = {
        get: vi.fn(async (ref) => {
          if (hasWritten) {
            throw new Error('Firestore transactions require all reads to be executed before all writes.');
          }
          if (ref.__collection === 'orders') {
            return { exists: !!orderData, data: () => orderData };
          }
          return { exists: true, data: () => ({ stock: stockById[ref.id] ?? 5 }) };
        }),
        update: vi.fn((ref, data) => {
          hasWritten = true;
          if (ref.__collection === 'orders') updates.push(data);
          else productUpdates.push({ productId: ref.id, data });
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
    const { db, updates, productUpdates } = makeFakeDb(orderData);
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(productUpdates).toHaveLength(0);
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'rejected' }));
  });

  // C1: sin hoistear las lecturas, la segunda vuelta del bucle llamaba tx.get()
  // despues de un tx.update() y la transaccion reventaba para cualquier pedido
  // con dos productos distintos.
  it('descuenta stock de un pedido con 2 productos sin leer despues de escribir', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const orderData = {
      status: 'pending',
      items: [
        { productId: 'p1', qty: 2, name: 'GDM', price: 1000 },
        { productId: 'p2', qty: 3, name: 'Bobina', price: 500 },
      ],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 3500,
    };
    const { db, updates, productUpdates } = makeFakeDb(orderData, { p1: 10, p2: 7 });
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await expect(handler(req, res)).resolves.toBeUndefined();

    expect(res.statusCode).toBe(200);
    expect(productUpdates).toEqual([
      { productId: 'p1', data: { stock: 8 } },
      { productId: 'p2', data: { stock: 4 } },
    ]);
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'paid' }));
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  // I2: Checkout Pro deja reintentar un pago rechazado contra la misma preferencia.
  it('marca como paid un pedido previamente rejected cuando llega el pago aprobado', async () => {
    const orderData = {
      status: 'pending',
      items: [{ productId: 'p1', qty: 1, name: 'GDM', price: 1000 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 1000,
    };
    const { db, updates, productUpdates } = makeFakeDb(orderData, { p1: 5 });
    mockGetDb.mockReturnValue(db);
    const { default: handler } = await import('../api/mp-webhook.js');

    mockGetPayment.mockResolvedValue({ status: 'rejected', external_reference: 'order-1' });
    const first = makeReqRes({ data: { id: 'pay-1' } });
    await handler(first.req, first.res);
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'rejected' }));
    orderData.status = 'rejected';

    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const second = makeReqRes({ data: { id: 'pay-2' } });
    await handler(second.req, second.res);

    expect(second.res.statusCode).toBe(200);
    expect(updates[1]).toEqual(expect.objectContaining({ status: 'paid' }));
    expect(productUpdates).toEqual([{ productId: 'p1', data: { stock: 4 } }]);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  // I3: el notification_url tambien recibe notificaciones merchant_order.
  it('ignora notificaciones que no son de tipo payment', async () => {
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'merchant_order', data: { id: 'mo-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ignored: true, reason: 'not a payment notification' });
    expect(mockGetPayment).not.toHaveBeenCalled();
  });

  // I6: si falla el correo despues de commitear `paid`, un 500 haria que el reintento
  // de Mercado Pago chocara con la guardia de idempotencia y el correo se perdiera.
  it('responde 200 aunque falle el envio del correo, y lo registra', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    mockSendEmail.mockRejectedValueOnce(new Error('Resend caido'));
    const orderData = {
      status: 'pending',
      items: [{ productId: 'p1', qty: 1, name: 'GDM', price: 1000 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 1000,
    };
    const { db, updates } = makeFakeDb(orderData, { p1: 5 });
    mockGetDb.mockReturnValue(db);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'paid' }));
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  // I7: senal de sobreventa para el panel admin.
  it('marca stockShortfall cuando el stock no alcanza para el pedido pagado', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const orderData = {
      status: 'pending',
      items: [{ productId: 'p1', qty: 3, name: 'GDM', price: 1000 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 3000,
    };
    const { db, updates, productUpdates } = makeFakeDb(orderData, { p1: 1 });
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(productUpdates).toEqual([{ productId: 'p1', data: { stock: 0 } }]);
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'paid', stockShortfall: true }));
  });

  it('no marca stockShortfall cuando hay stock suficiente', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: 'order-1' });
    const orderData = {
      status: 'pending',
      items: [{ productId: 'p1', qty: 1, name: 'GDM', price: 1000 }],
      customer: { nombre: 'Ana' },
      shipping: { direccion: 'Calle 1' },
      total: 1000,
    };
    const { db, updates } = makeFakeDb(orderData, { p1: 5 });
    mockGetDb.mockReturnValue(db);

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ data: { id: 'pay-1' } });
    await handler(req, res);

    expect(updates[0]).not.toHaveProperty('stockShortfall');
  });
});
