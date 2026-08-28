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

  it('escapa los datos del cliente en el HTML del correo', async () => {
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await sendOrderPaidEmail({
      orderId: 'order-1',
      items: [{ name: '<script>alert(1)</script>', price: 1000, qty: 1 }],
      customer: {
        nombre: '<img src=x onerror=alert(1)>',
        telefono: '"300"',
        correo: "ana@example.com'",
      },
      shipping: { direccion: '<a href="http://phishing">Calle 1</a>', ciudad: 'Ibague', departamento: 'Tolima' },
      total: 1000,
    });

    const { html } = mockSend.mock.calls[0][0];
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<a href="http://phishing">');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;a href=&quot;http://phishing&quot;&gt;');
    // Los campos numericos siguen formateandose, no escapandose.
    expect(html).toContain('1.000');
  });

  it('lanza error claro si falta RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY;
    const { sendOrderPaidEmail } = await import('../api/_lib/resend.js');
    await expect(
      sendOrderPaidEmail({ orderId: 'x', items: [], customer: {}, shipping: {}, total: 0 })
    ).rejects.toThrow(/RESEND_API_KEY/);
  });
});
