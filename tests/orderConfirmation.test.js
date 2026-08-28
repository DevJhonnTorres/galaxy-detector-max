// tests/orderConfirmation.test.js
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderOrderSummary, mountOrderConfirmation } from '../src/orderConfirmation.js';
import { getCart } from '../src/cart.js';

describe('renderOrderSummary', () => {
  it('muestra mensaje si no hay pedido', () => {
    expect(renderOrderSummary(null)).toContain('No encontramos tu pedido');
  });

  it('muestra el resumen del pedido pagado', () => {
    const html = renderOrderSummary({
      orderId: 'order-1',
      status: 'paid',
      items: [{ name: 'GDM', qty: 1 }],
      total: 2500000,
      customer: { nombre: 'Ana' },
    });
    expect(html).toContain('Ana');
    expect(html).toContain('paid');
    expect(html).toContain('2.500.000');
  });

  it('usa un encabezado neutral, valido tambien en la pagina de pago fallido', () => {
    const html = renderOrderSummary({
      status: 'rejected',
      items: [],
      total: 1000,
      customer: { nombre: 'Ana' },
    });
    expect(html).not.toContain('Gracias por tu compra');
    expect(html).toContain('Pedido de Ana');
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

    expect(container.innerHTML).toContain('paid');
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
