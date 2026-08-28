import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getPaymentStatus = vi.fn();
const sendOrderPaidEmail = vi.fn();
const rpc = vi.fn();
const maybeSingle = vi.fn();

vi.mock('@base-org/account', () => ({ getPaymentStatus }));
vi.mock('../api/_lib/resend.js', () => ({ sendOrderPaidEmail }));
vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
    rpc,
  }),
}));

const handler = (await import('../api/confirm-base-payment.js')).default;

const TX = `0x${'a'.repeat(64)}`;
const ORDER_ID = '11111111-1111-1111-1111-111111111111';
const RECIPIENT = '0x1111111111111111111111111111111111111111';
const env = { ...process.env };

function makeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

const pendingOrder = { id: ORDER_ID, status: 'pending', payment_method: 'basepay', usdc_amount: '75.000000' };

beforeEach(() => {
  getPaymentStatus.mockReset();
  sendOrderPaidEmail.mockReset();
  rpc.mockReset();
  maybeSingle.mockReset();
  process.env.BASE_PAY_RECIPIENT = RECIPIENT;
  process.env.BASE_PAY_TESTNET = 'true';
});
afterEach(() => {
  process.env = { ...env };
});

describe('confirm-base-payment', () => {
  it('marca el pedido pagado cuando la transaccion esta completada', async () => {
    maybeSingle.mockResolvedValue({ data: pendingOrder, error: null });
    getPaymentStatus.mockResolvedValue({ status: 'completed', id: TX, message: 'ok' });
    rpc.mockResolvedValue({
      data: { outcome: 'paid', order: { items: [], customer: {}, shipping: {}, total: 300000 } },
      error: null,
    });

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'paid' });
    expect(rpc).toHaveBeenCalledWith('confirm_order_payment', {
      p_order_id: ORDER_ID,
      p_payment_id: TX,
      p_status: 'approved',
    });
    expect(sendOrderPaidEmail).toHaveBeenCalled();
  });

  it('verifica contra el monto guardado en la base, no contra lo que envie el cliente', async () => {
    maybeSingle.mockResolvedValue({ data: pendingOrder, error: null });
    getPaymentStatus.mockResolvedValue({ status: 'completed', id: TX, message: 'ok' });
    rpc.mockResolvedValue({ data: { outcome: 'paid', order: {} }, error: null });

    const res = makeRes();
    await handler(
      { method: 'POST', body: { orderId: ORDER_ID, txId: TX, usdcAmount: '0.01', recipient: '0xdead' } },
      res,
    );

    expect(getPaymentStatus).toHaveBeenCalledWith({
      id: TX,
      expectedPayment: { amount: '75.00', recipient: RECIPIENT },
      testnet: true,
    });
  });

  it('no marca nada pagado si la transaccion sigue pendiente', async () => {
    maybeSingle.mockResolvedValue({ data: pendingOrder, error: null });
    getPaymentStatus.mockResolvedValue({ status: 'pending', id: TX, message: 'en curso' });

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.body).toEqual({ status: 'pending' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('no marca nada pagado si la transaccion no existe o fallo', async () => {
    for (const status of ['failed', 'not_found']) {
      rpc.mockReset();
      maybeSingle.mockResolvedValue({ data: pendingOrder, error: null });
      getPaymentStatus.mockResolvedValue({ status, id: TX, message: 'nope' });

      const res = makeRes();
      await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

      expect(res.body.status).toBe(status);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it('rechaza un hash con formato invalido antes de tocar la base', async () => {
    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: '0x123' } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_TX');
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it('rechaza un pedido que no es de Base Pay', async () => {
    maybeSingle.mockResolvedValue({
      data: { ...pendingOrder, payment_method: 'mercadopago' },
      error: null,
    });

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('WRONG_METHOD');
    expect(getPaymentStatus).not.toHaveBeenCalled();
  });

  it('es idempotente: reintentar sobre un pedido ya pagado no vuelve a cobrar ni notificar', async () => {
    maybeSingle.mockResolvedValue({ data: { ...pendingOrder, status: 'paid' }, error: null });

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.body).toEqual({ status: 'paid' });
    expect(getPaymentStatus).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(sendOrderPaidEmail).not.toHaveBeenCalled();
  });

  it('responde 200 aunque falle el correo: el pago ya ocurrio onchain', async () => {
    maybeSingle.mockResolvedValue({ data: pendingOrder, error: null });
    getPaymentStatus.mockResolvedValue({ status: 'completed', id: TX, message: 'ok' });
    rpc.mockResolvedValue({ data: { outcome: 'paid', order: {} }, error: null });
    sendOrderPaidEmail.mockRejectedValue(new Error('resend caido'));

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'paid' });
  });

  it('devuelve 404 si el pedido no existe', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const res = makeRes();
    await handler({ method: 'POST', body: { orderId: ORDER_ID, txId: TX } }, res);

    expect(res.statusCode).toBe(404);
  });
});
