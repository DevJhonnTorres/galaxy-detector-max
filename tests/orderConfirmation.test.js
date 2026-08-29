// tests/orderConfirmation.test.js
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderOrderSummary, mountOrderConfirmation } from '../src/orderConfirmation.js';
import { getCart } from '../src/cart.js';

describe('renderOrderSummary', () => {
  it('muestra mensaje si no hay pedido', () => {
    expect(renderOrderSummary(null)).toContain('No encontramos tu pedido');
  });

  it('muestra contacto, envio, articulos y total del pedido pagado', () => {
    const html = renderOrderSummary({
      orderId: '11111111-2222-3333-4444-abcdef123456',
      status: 'paid',
      createdAt: '2026-08-29T10:00:00Z',
      items: [{ name: 'GDM', qty: 2, price: 1250000 }],
      total: 2500000,
      customer: { nombre: 'Ana', correo: 'ana@example.com', telefono: '3001234567' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima', pais: 'Colombia' },
    });
    expect(html).toContain('Ana');
    expect(html).toContain('ana@example.com');
    expect(html).toContain('3001234567');
    expect(html).toContain('Calle 1');
    expect(html).toContain('Ibague');
    expect(html).toContain('Pagado');
    expect(html).toContain('2.500.000');
    // Importe de linea: 2 x 1.250.000
    expect(html).toContain('$2.500.000');
  });

  it('traduce el estado en vez de mostrar el valor tecnico', () => {
    const html = renderOrderSummary({
      orderId: 'order-1', status: 'rejected', items: [], total: 1000,
      customer: { nombre: 'Ana' }, shipping: {},
    });
    expect(html).toContain('Pago rechazado');
    expect(html).not.toContain('>rejected<');
  });

  it('no revienta si faltan envio, contacto o fecha', () => {
    const html = renderOrderSummary({ orderId: 'order-1', status: 'pending', items: [], total: 0 });
    expect(html).toContain('Sin direccion registrada');
    expect(html).toContain('Pendiente de pago');
  });

  it('escapa los datos del cliente (XSS)', () => {
    const html = renderOrderSummary({
      orderId: 'order-1', status: 'paid', items: [{ name: '<script>alert(1)</script>', qty: 1, price: 10 }],
      total: 10,
      customer: { nombre: '<img src=x onerror=alert(1)>' },
      shipping: { direccion: '<b>Calle</b>' },
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<b>Calle</b>');
    expect(html).toContain('&lt;script&gt;');
  });
});

function makeFakeStorage(initialCart) {
  const data = { gdm_cart: JSON.stringify(initialCart) };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = value; },
  };
}

function stubBrowser(order) {
  globalThis.window = { location: { search: '?id=order-1' } };
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => order }));
}

afterEach(() => {
  delete globalThis.window;
  delete globalThis.fetch;
  vi.restoreAllMocks();
});

describe('mountOrderConfirmation', () => {
  it('vacia el carrito cuando el pedido quedo pagado', async () => {
    stubBrowser({ status: 'paid', items: [{ name: 'GDM', qty: 1 }], total: 1000, customer: { nombre: 'Ana' } });
    const storage = makeFakeStorage([{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }]);
    const container = { innerHTML: '' };

    await mountOrderConfirmation(container, storage);

    expect(container.innerHTML).toContain('Pagado');
    expect(getCart(storage)).toEqual([]);
  });

  it('conserva el carrito si el pedido fue rechazado, para poder reintentar', async () => {
    stubBrowser({ status: 'rejected', items: [{ name: 'GDM', qty: 1 }], total: 1000, customer: { nombre: 'Ana' } });
    const cart = [{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }];
    const storage = makeFakeStorage(cart);
    const container = { innerHTML: '' };

    await mountOrderConfirmation(container, storage);

    expect(getCart(storage)).toEqual(cart);
  });

  it('conserva el carrito si el pedido sigue pendiente', async () => {
    stubBrowser({ status: 'pending', items: [{ name: 'GDM', qty: 1 }], total: 1000, customer: { nombre: 'Ana' } });
    const cart = [{ productId: 'p1', name: 'GDM', price: 1000, qty: 1 }];
    const storage = makeFakeStorage(cart);
    const container = { innerHTML: '' };

    await mountOrderConfirmation(container, storage);

    expect(getCart(storage)).toEqual(cart);
  });
});
