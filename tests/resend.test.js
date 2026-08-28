import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSend = vi.fn(async () => ({ id: 'email-1' }));

vi.mock('resend', () => ({
  Resend: vi.fn(function () { this.emails = { send: mockSend }; }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RESEND_API_KEY = 're_test';
  process.env.NOTIFY_EMAIL_TO = 'dueno@example.com';
});

describe('sendOrderPaidEmail', () => {
  it('envia el correo con el resumen del pedido', async () => {
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await sendOrderPaidEmail({
      orderId: 'order-1',
      items: [{ name: 'Galaxy Detector Max', price: 2500000, qty: 1 }],
      customer: { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      total: 2500000,
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'dueno@example.com', subject: expect.stringContaining('order-1') })
    );
  });

  it('lanza error claro si falta RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY;
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await expect(
      sendOrderPaidEmail({ orderId: 'x', items: [], customer: {}, shipping: {}, total: 0 })
    ).rejects.toThrow(/RESEND_API_KEY/);
  });
});
