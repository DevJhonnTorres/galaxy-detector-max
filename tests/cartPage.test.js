import { describe, it, expect } from 'vitest';
import { renderCartTable } from '../src/cartPage.js';

describe('renderCartTable', () => {
  it('muestra mensaje si el carrito esta vacio', () => {
    expect(renderCartTable([])).toContain('El carrito esta vacio');
  });

  it('renderiza una fila por item con su subtotal', () => {
    const html = renderCartTable([{ productId: 'p1', name: 'GDM', price: 1000, qty: 2 }]);
    expect(html).toContain('GDM');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('2.000');
  });
});
