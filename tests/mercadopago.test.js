import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreate = vi.fn(async () => ({ id: 'pref-123', init_point: 'https://mp.example/pay/pref-123' }));
const mockGet = vi.fn(async () => ({ status: 'approved', external_reference: 'order-1' }));

vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(function (opts) { this.opts = opts; }),
  Preference: vi.fn(function () { this.create = mockCreate; }),
  Payment: vi.fn(function () { this.get = mockGet; }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.MP_ACCESS_TOKEN = 'TEST-token';
});

describe('createPreference', () => {
  it('crea la preferencia con los items e items del pedido', async () => {
    const { createPreference } = await import('../api/_lib/mercadopago.js');
    const result = await createPreference({
      orderId: 'order-1',
      items: [{ name: 'Galaxy Detector Max', price: 2500000, qty: 1 }],
      backUrls: { success: 's', failure: 'f', pending: 'p' },
      notificationUrl: 'https://site/api/mp-webhook',
    });
    expect(result).toEqual({ id: 'pref-123', initPoint: 'https://mp.example/pay/pref-123' });
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          external_reference: 'order-1',
          notification_url: 'https://site/api/mp-webhook',
        }),
      })
    );
  });

  it('lanza error claro si falta MP_ACCESS_TOKEN', async () => {
    delete process.env.MP_ACCESS_TOKEN;
    const { createPreference } = await import('../api/_lib/mercadopago.js');
    await expect(
      createPreference({ orderId: 'x', items: [], backUrls: {}, notificationUrl: 'x' })
    ).rejects.toThrow(/MP_ACCESS_TOKEN/);
  });
});

describe('getPayment', () => {
  it('devuelve el pago consultado por id', async () => {
    process.env.MP_ACCESS_TOKEN = 'TEST-token';
    const { getPayment } = await import('../api/_lib/mercadopago.js');
    const result = await getPayment('pay-1');
    expect(result).toEqual({ status: 'approved', external_reference: 'order-1' });
    expect(mockGet).toHaveBeenCalledWith({ id: 'pay-1' });
  });
});
