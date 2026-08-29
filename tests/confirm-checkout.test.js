import { describe, it, expect, vi, beforeEach } from 'vitest';

const retrieveCheckoutSession = vi.fn();
const sendOrderPaidEmail = vi.fn();
const sendCustomerReceiptEmail = vi.fn();
const rpc = vi.fn();
const maybeSingle = vi.fn();

vi.mock('../api/_lib/stripe.js', () => ({ retrieveCheckoutSession }));
vi.mock('../api/_lib/resend.js', () => ({ sendOrderPaidEmail, sendCustomerReceiptEmail }));
vi.mock('../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
    rpc,
  }),
}));

const handler = (await import('../api/confirm-checkout.js')).default;

const ORDER_ID = '11111111-1111-1111-1111-111111111111';
const pendiente = { id: ORDER_ID, status: 'pending', checkout_session_id: 'cs_1' };

function res() {
  return {
    statusCode: null, body: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
  };
}
const req = (body) => ({ method: 'POST', body });

beforeEach(() => {
  retrieveCheckoutSession.mockReset();
  sendOrderPaidEmail.mockReset();
  sendCustomerReceiptEmail.mockReset();
  rpc.mockReset();
  maybeSingle.mockReset();
  rpc.mockResolvedValue({ data: { outcome: 'paid', order: {} }, error: null });
});

describe('confirm-checkout', () => {
  it('confirma el pedido si Stripe dice que la sesion esta pagada', async () => {
    maybeSingle.mockResolvedValue({ data: pendiente, error: null });
    retrieveCheckoutSession.mockResolvedValue({ payment_status: 'paid', payment_intent: 'pi_1' });

    const r = res();
    await handler(req({ orderId: ORDER_ID }), r);

    expect(r.body).toEqual({ status: 'paid' });
    expect(rpc).toHaveBeenCalledWith('confirm_order_payment', {
      p_order_id: ORDER_ID, p_payment_id: 'pi_1', p_status: 'approved',
    });
    expect(sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('no confirma nada si Stripe dice que no esta pagada', async () => {
    maybeSingle.mockResolvedValue({ data: pendiente, error: null });
    retrieveCheckoutSession.mockResolvedValue({ payment_status: 'unpaid' });

    const r = res();
    await handler(req({ orderId: ORDER_ID }), r);

    expect(r.body.status).toBe('pending');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('el estado del pago nunca lo decide quien llama', async () => {
    maybeSingle.mockResolvedValue({ data: pendiente, error: null });
    retrieveCheckoutSession.mockResolvedValue({ payment_status: 'unpaid' });

    const r = res();
    await handler(req({ orderId: ORDER_ID, status: 'paid', payment_status: 'paid' }), r);

    expect(rpc).not.toHaveBeenCalled();
  });

  it('si el webhook llego primero no vuelve a confirmar ni a notificar', async () => {
    maybeSingle.mockResolvedValue({ data: { ...pendiente, status: 'paid' }, error: null });

    const r = res();
    await handler(req({ orderId: ORDER_ID }), r);

    expect(r.body).toEqual({ status: 'paid' });
    expect(retrieveCheckoutSession).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(sendOrderPaidEmail).not.toHaveBeenCalled();
  });

  it('devuelve 404 si el pedido no existe', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    const r = res();
    await handler(req({ orderId: ORDER_ID }), r);
    expect(r.statusCode).toBe(404);
  });

  it('rechaza un id de pedido invalido antes de tocar la base', async () => {
    const r = res();
    await handler(req({}), r);
    expect(r.statusCode).toBe(400);
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it('responde 200 aunque falle el correo: el cobro ya ocurrio', async () => {
    maybeSingle.mockResolvedValue({ data: pendiente, error: null });
    retrieveCheckoutSession.mockResolvedValue({ payment_status: 'paid', payment_intent: 'pi_1' });
    sendOrderPaidEmail.mockRejectedValue(new Error('resend caido'));

    const r = res();
    await handler(req({ orderId: ORDER_ID }), r);
    expect(r.statusCode).toBe(200);
  });

  it('rechaza metodos distintos de POST', async () => {
    const r = res();
    await handler({ method: 'GET' }, r);
    expect(r.statusCode).toBe(405);
  });
});
