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
    // El asunto lleva la referencia corta, no el uuid entero.
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'dueno@example.com', subject: expect.stringContaining('ORDER1') })
    );
    const { html, replyTo } = mockSend.mock.calls[0][0];
    expect(replyTo).toBe('ana@example.com');
    expect(html).toContain('Calle 1');
    expect(html).toContain('3001234567');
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

describe('sendCustomerReceiptEmail', () => {
  const pedido = {
    orderId: '11111111-2222-3333-4444-abcdef123456',
    items: [{ name: 'Galaxy Detector Max', price: 300000, qty: 2 }],
    customer: { nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com' },
    shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima', pais: 'Colombia' },
    total: 600000,
  };

  it('envia el recibo al correo del cliente con articulos, envio y total', async () => {
    const { sendCustomerReceiptEmail } = await import('../api/_lib/resend.js');
    await sendCustomerReceiptEmail(pedido, 'https://tienda.example');

    const enviado = mockSend.mock.calls[0][0];
    expect(enviado.to).toBe('ana@example.com');
    expect(enviado.subject).toContain('EF123456');
    expect(enviado.html).toContain('Ana');
    expect(enviado.html).toContain('Galaxy Detector Max');
    expect(enviado.html).toContain('600.000');
    expect(enviado.html).toContain('Calle 1');
    expect(enviado.html).toContain('https://tienda.example/tienda/gracias.html?id=11111111-2222-3333-4444-abcdef123456');
  });

  it('no intenta enviar nada si el pedido no tiene correo', async () => {
    const { sendCustomerReceiptEmail } = await import('../api/_lib/resend.js');
    await sendCustomerReceiptEmail({ ...pedido, customer: { nombre: 'Ana' } }, 'https://tienda.example');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('omite el boton si no hay URL del sitio', async () => {
    const { sendCustomerReceiptEmail } = await import('../api/_lib/resend.js');
    await sendCustomerReceiptEmail(pedido, null);
    expect(mockSend.mock.calls[0][0].html).not.toContain('Ver mi comprobante');
  });

  it('escapa los datos del cliente en el recibo', async () => {
    const { sendCustomerReceiptEmail } = await import('../api/_lib/resend.js');
    await sendCustomerReceiptEmail({
      ...pedido,
      customer: { nombre: '<script>alert(1)</script>', correo: 'ana@example.com' },
      shipping: { direccion: '<b>Calle</b>' },
    }, 'https://tienda.example');

    const { html } = mockSend.mock.calls[0][0];
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<b>Calle</b>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('alternativa en texto plano', () => {
  it('ambos correos incluyen version en texto, que mejora la entrega', async () => {
    const { sendOrderPaidEmail, sendCustomerReceiptEmail } = await import('../api/_lib/resend.js');
    const pedido = {
      orderId: 'order-1',
      items: [{ name: 'GDM', price: 300000, qty: 2 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima' },
      total: 600000,
    };

    await sendOrderPaidEmail(pedido);
    const aviso = mockSend.mock.calls[0][0];
    expect(aviso.text).toContain('600.000');
    expect(aviso.text).toContain('Calle 1');
    expect(aviso.text).not.toContain('<');

    await sendCustomerReceiptEmail(pedido, 'https://tienda.example');
    const recibo = mockSend.mock.calls[1][0];
    expect(recibo.text).toContain('Ana');
    expect(recibo.text).toContain('https://tienda.example/tienda/gracias.html?id=order-1');
    expect(recibo.text).not.toContain('<');
  });
});
