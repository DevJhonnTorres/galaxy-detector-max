import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));

import { renderProductCard, renderCatalog } from '../src/catalog.js';

describe('renderProductCard', () => {
  it('incluye nombre, precio y boton de agregar con el id del producto', () => {
    const html = renderProductCard({ id: 'p1', name: 'Galaxy Detector Max', price: 2500000, images: ['a.jpg'] });
    expect(html).toContain('Galaxy Detector Max');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('2.500.000');
  });

  it('no revienta si el producto no tiene precio valido', () => {
    expect(() => renderProductCard({ id: 'p1', name: 'GDM', images: [] })).not.toThrow();
    expect(renderProductCard({ id: 'p1', name: 'GDM', price: 'abc', images: [] })).toContain('$0');
  });
});

describe('renderCatalog', () => {
  it('muestra mensaje si no hay productos', () => {
    expect(renderCatalog([])).toContain('No hay productos');
  });

  it('renderiza una card por producto', () => {
    const html = renderCatalog([
      { id: 'p1', name: 'A', price: 1000, images: [] },
      { id: 'p2', name: 'B', price: 2000, images: [] },
    ]);
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('data-id="p2"');
  });
});
