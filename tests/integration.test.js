// tests/integration.test.js
//
// Todos los demas tests mockean a sus colaboradores, asi que nada ejercita el
// traspaso real entre lo que /api/create-order escribe en Firestore y lo que
// /api/mp-webhook lee de vuelta bajo las reglas de transaccion del SDK real.
// Asi paso desapercibido C1 (lectura despues de escritura dentro de la transaccion).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDb = vi.fn();
const mockCreatePreference = vi.fn();
const mockGetPayment = vi.fn();
const mockSendEmail = vi.fn(async () => {});

vi.mock('../api/_lib/firebaseAdmin.js', () => ({
  getFirestoreDb: (...args) => mockGetDb(...args),
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));
vi.mock('../api/_lib/mercadopago.js', () => ({
  createPreference: (...args) => mockCreatePreference(...args),
  getPayment: (...args) => mockGetPayment(...args),
}));
vi.mock('../api/_lib/resend.js', () => ({
  sendOrderPaidEmail: (...args) => mockSendEmail(...args),
}));

// Firestore en memoria, compartido por los dos handlers. `runTransaction` aplica la
// MISMA regla que el SDK real: prohibido leer despues de haber escrito.
function createFakeFirestore(initialData = {}) {
  const store = {};
  for (const [collectionName, docs] of Object.entries(initialData)) {
    store[collectionName] = {};
    for (const [docId, data] of Object.entries(docs)) store[collectionName][docId] = { ...data };
  }
  let autoId = 0;

  function ensureCollection(name) {
    if (!store[name]) store[name] = {};
    return store[name];
  }

  function makeDocRef(collectionName, id) {
    return {
      id,
      __collection: collectionName,
      async get() {
        const data = ensureCollection(collectionName)[id];
        return { id, exists: data !== undefined, data: () => (data === undefined ? undefined : { ...data }) };
      },
      async update(patch) {
        const collection = ensureCollection(collectionName);
        if (collection[id] === undefined) {
          throw new Error(`documento inexistente: ${collectionName}/${id}`);
        }
        collection[id] = { ...collection[id], ...patch };
      },
    };
  }

  return {
    __store: store,
    collection(name) {
      return {
        doc: (id) => makeDocRef(name, id),
        async add(data) {
          autoId += 1;
          const id = `${name}-${autoId}`;
          ensureCollection(name)[id] = { ...data };
          return makeDocRef(name, id);
        },
      };
    },
    async runTransaction(fn) {
      let hasWritten = false;
      const tx = {
        async get(ref) {
          if (hasWritten) {
            throw new Error('Firestore transactions require all reads to be executed before all writes.');
          }
          return ref.get();
        },
        update(ref, patch) {
          hasWritten = true;
          const collection = ensureCollection(ref.__collection);
          collection[ref.id] = { ...collection[ref.id], ...patch };
        },
        set(ref, data) {
          hasWritten = true;
          ensureCollection(ref.__collection)[ref.id] = { ...data };
        },
      };
      return fn(tx);
    },
  };
}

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

beforeEach(() => {
  vi.clearAllMocks();
});

describe('integracion create-order -> mp-webhook -> stock', () => {
  it('un pedido de 2 productos queda paid y descuenta el stock de ambos', async () => {
    const db = createFakeFirestore({
      products: {
        p1: { name: 'Galaxy Detector Max', price: 2500000, stock: 5, active: true },
        p2: { name: 'Bobina extra', price: 300000, stock: 3, active: true },
      },
    });
    mockGetDb.mockReturnValue(db);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: createOrder } = await import('../api/create-order.js');
    const created = makeReqRes({
      items: [{ productId: 'p1', qty: 2 }, { productId: 'p2', qty: 1 }],
      customer: { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await createOrder(created.req, created.res);

    expect(created.res.statusCode).toBe(200);
    const orderId = created.res.body.orderId;
    expect(db.__store.orders[orderId]).toEqual(
      expect.objectContaining({ status: 'pending', total: 5300000, mpPreferenceId: 'pref-1' })
    );

    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: orderId });

    const { default: mpWebhook } = await import('../api/mp-webhook.js');
    const notified = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await mpWebhook(notified.req, notified.res);

    expect(notified.res.statusCode).toBe(200);
    expect(db.__store.orders[orderId].status).toBe('paid');
    expect(db.__store.orders[orderId].mpPaymentId).toBe('pay-1');
    expect(db.__store.orders[orderId].stockShortfall).toBeUndefined();
    expect(db.__store.products.p1.stock).toBe(3);
    expect(db.__store.products.p2.stock).toBe(2);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });
});
