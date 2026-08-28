import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));

import { validateProductForm, renderProductRow } from '../src/adminProducts.js';

describe('validateProductForm', () => {
  it('acepta datos validos', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '2500000', stock: '5' });
    expect(result.ok).toBe(true);
  });

  it('rechaza precio no positivo', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '0', stock: '5' });
    expect(result.ok).toBe(false);
    expect(result.errors.price).toBeDefined();
  });

  it('rechaza stock negativo o no entero', () => {
    const result = validateProductForm({ name: 'GDM', slug: 'gdm', price: '1000', stock: '-1' });
    expect(result.ok).toBe(false);
    expect(result.errors.stock).toBeDefined();
  });

  it('rechaza nombre o slug vacios', () => {
    const result = validateProductForm({ name: '', slug: '', price: '1000', stock: '1' });
    expect(result.ok).toBe(false);
    expect(result.errors.name).toBeDefined();
    expect(result.errors.slug).toBeDefined();
  });
});

describe('renderProductRow', () => {
  it('muestra los datos del producto, su estado y un boton de editar', () => {
    const html = renderProductRow({ id: 'p1', name: 'GDM', price: 1000, stock: 5, active: true });
    expect(html).toContain('GDM');
    expect(html).toContain('data-id="p1"');
    expect(html).toContain('Activo');
    expect(html).toContain('1.000');
    expect(html).toContain('class="edit-product" data-id="p1"');
  });

  it('no revienta si el producto no tiene precio valido', () => {
    expect(() => renderProductRow({ id: 'p1', name: 'GDM', stock: 5, active: true })).not.toThrow();
    const html = renderProductRow({ id: 'p1', name: 'GDM', price: 'abc', stock: 5, active: true });
    expect(html).toContain('$0');
  });
});
