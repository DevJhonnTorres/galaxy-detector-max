import { describe, it, expect, vi, beforeEach } from 'vitest';

const buildWebhookEvent = vi.fn();
const sendOrderPaidEmail = vi.fn();
const sendCustomerReceiptEmail = vi.fn();
const rpc = vi.fn();

vi.mock('../api/_lib/stripe.js', () => ({ buildWebhookEvent, createCheckoutSession: vi.fn() }));
vi.mock('../api/_lib/resend.js', () => ({ sendOrderPaidEmail, sendCustomerReceiptEmail }));
vi.mock('../api/_lib/supabaseAdmin.js', () => ({ getSupabaseAdmin: () => ({ rpc }) }));

const handler = (await import('../api/stripe-webhook.js')).default;

const ORDER_ID = '11111111-1111-1111-1111-111111111111';

function req(evento) {
  buildWebhookEvent.mockReturnValue(evento);
  return {
    method: 'POST',
    headers: { 'stripe-signature': 'firma' },
    async *[Symbol.asyncIterator]() { yield Buffer.from('{}'); },
  };
}

function res() {
  return {
    statusCode: null, body: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
  };
}

const sesion = (extra = {}) => ({
  type: 'checkout.session.completed',
  data: { object: { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { orderId: ORDER_ID }, ...extra } },
});

beforeEach(() => {
  buildWebhookEvent.mockReset();
  sendOrderPaidEmail.mockReset();
  sendCustomerReceiptEmail.mockReset();
  rpc.mockReset();
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_prueba';
  rpc.mockResolvedValue({ data: { outcome: 'paid', order: {} }, error: null });
});

describe('stripe-webhook', () => {
  it('confirma el pedido cuando la sesion se completa y esta pagada', async () => {
    const r = res();
    await handler(req(sesion()), r);

    expect(r.statusCode).toBe(200);
    expect(rpc).toHaveBeenCalledWith('confirm_order_payment', {
      p_order_id: ORDER_ID, p_payment_id: 'pi_1', p_status: 'approved',
    });
    expect(sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('rechaza con 400 si la firma no valida, sin tocar la base', async () => {
    buildWebhookEvent.mockImplementation(() => { throw new Error('firma invalida'); });
    const r = res();
    await handler({
      method: 'POST', headers: {},
      async *[Symbol.asyncIterator]() { yield Buffer.from('{}'); },
    }, r);

    expect(r.statusCode).toBe(400);
    expect(r.body.error).toBe('INVALID_SIGNATURE');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('no confirma nada si la sesion se completo pero aun no esta pagada', async () => {
    const r = res();
    await handler(req(sesion({ payment_status: 'unpaid' })), r);

    expect(r.statusCode).toBe(200);
    expect(r.body.pending).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('confirma cuando un pago asincrono se completa despues', async () => {
    const r = res();
    await handler(req({
      type: 'checkout.session.async_payment_succeeded',
      data: { object: { payment_status: 'paid', payment_intent: 'pi_2', metadata: { orderId: ORDER_ID } } },
    }), r);

    expect(rpc.mock.calls[0][1].p_status).toBe('approved');
  });

  it('marca rechazado y cancelado sin descontar stock', async () => {
    rpc.mockResolvedValue({ data: { outcome: 'not_approved' }, error: null });

    for (const [tipo, esperado] of [
      ['checkout.session.async_payment_failed', 'rejected'],
      ['checkout.session.expired', 'cancelled'],
    ]) {
      rpc.mockClear();
      const r = res();
      await handler(req({ type: tipo, data: { object: { payment_intent: 'pi_3', metadata: { orderId: ORDER_ID } } } }), r);
      expect(rpc.mock.calls[0][1].p_status).toBe(esperado);
      expect(sendOrderPaidEmail).not.toHaveBeenCalled();
    }
  });

  it('acepta sin procesar los eventos que no le competen', async () => {
    const r = res();
    await handler(req({ type: 'customer.created', data: { object: {} } }), r);

    expect(r.statusCode).toBe(200);
    expect(r.body.ignored).toBe('customer.created');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('usa client_reference_id si falta metadata', async () => {
    const r = res();
    await handler(req({
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', payment_intent: 'pi_4', client_reference_id: ORDER_ID } },
    }), r);

    expect(rpc.mock.calls[0][1].p_order_id).toBe(ORDER_ID);
  });

  it('devuelve 502 si falla la base, para que Stripe reintente', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const r = res();
    await handler(req(sesion()), r);

    expect(r.statusCode).toBe(502);
  });

  it('responde 200 aunque falle el correo: el cobro ya ocurrio', async () => {
    sendOrderPaidEmail.mockRejectedValue(new Error('resend caido'));
    const r = res();
    await handler(req(sesion()), r);

    expect(r.statusCode).toBe(200);
  });

  it('rechaza metodos distintos de POST', async () => {
    const r = res();
    await handler({ method: 'GET', headers: {} }, r);
    expect(r.statusCode).toBe(405);
  });
});
