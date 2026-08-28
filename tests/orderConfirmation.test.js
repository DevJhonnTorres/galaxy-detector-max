// tests/orderConfirmation.test.js
import { describe, it, expect } from 'vitest';
import { renderOrderSummary } from '../src/orderConfirmation.js';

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
});
