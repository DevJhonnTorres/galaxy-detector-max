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
  it('rechaza metodos distintos de POST', async () => {
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({});
    req.method = 'GET';
    await handler(req, res);
    expect(res.statusCode).toBe(405);
  });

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
    expect(res.body.error).toBe('MISSING_PAYMENT_ID');
  });

  it('devuelve 502 si no se puede consultar el pago en Mercado Pago', async () => {
    mockGetPayment.mockRejectedValue(new Error('MP caido'));
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);
    expect(res.statusCode).toBe(502);
    expect(res.body.error).toBe('MP_LOOKUP_FAILED');
  });

  it('ignora el pago si no trae external_reference', async () => {
    mockGetPayment.mockResolvedValue({ status: 'approved', external_reference: null });
    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ignored: true });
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
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', total: 2000 })
    );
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
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { default: handler } = await import('../api/mp-webhook.js');
    const { req, res } = makeReqRes({ type: 'payment', data: { id: 'pay-1' } });
    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(mockSendEmail).not.toHaveBeenCalled();
    errorSpy.mockRestore();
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
