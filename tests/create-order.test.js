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

  it('rechaza datos de envio incompletos', async () => {
    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
      shipping: { direccion: '', ciudad: '', departamento: '' },
    });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_SHIPPING');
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

  it('solo guarda los campos conocidos de cliente y envio, recortados a 200 caracteres', async () => {
    const productDoc = { get: vi.fn(async () => makeProductSnap(true, { name: 'GDM', price: 1000, stock: 5, active: true })) };
    const orderRef = { id: 'order-4', update: vi.fn(async () => {}) };
    const ordersCollection = { add: vi.fn(async () => orderRef) };
    const db = {
      collection: vi.fn((name) => {
        if (name === 'products') return { doc: () => productDoc };
        if (name === 'orders') return ordersCollection;
      }),
    };
    mockGetDb.mockReturnValue(db);
    mockCreatePreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.example/pay' });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: 'A'.repeat(500), telefono: '300', correo: 'a@a.com', isAdmin: true },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima', notas: 'campo inesperado' },
    });
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const written = ordersCollection.add.mock.calls[0][0];
    expect(Object.keys(written.customer).sort()).toEqual(['correo', 'nombre', 'telefono']);
    expect(Object.keys(written.shipping).sort()).toEqual(
      ['ciudad', 'codigoPostal', 'departamento', 'direccion', 'pais']
    );
    expect(written.customer.isAdmin).toBeUndefined();
    expect(written.shipping.notas).toBeUndefined();
    expect(written.customer.nombre).toHaveLength(200);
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

  it('responde 502 con FIRESTORE_ERROR si falla la lectura/escritura en Firestore', async () => {
    mockGetDb.mockImplementation(() => {
      throw new Error('Firestore no disponible');
    });

    const { default: handler } = await import('../api/create-order.js');
    const { req, res } = makeReqRes({
      items: [{ productId: 'p1', qty: 1 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'a@a.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
    });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body.error).toBe('FIRESTORE_ERROR');
    expect(mockCreatePreference).not.toHaveBeenCalled();
  });

  it('responde 502 aunque marcar el pedido como failed tambien falle', async () => {
    const productDoc = { get: vi.fn(async () => makeProductSnap(true, { name: 'GDM', price: 1000, stock: 5, active: true })) };
    const orderRef = {
      id: 'order-3',
      update: vi.fn(async () => { throw new Error('no se pudo actualizar el pedido'); }),
    };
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
    expect(res.body.error).toBe('MP_PREFERENCE_FAILED');
  });
});
