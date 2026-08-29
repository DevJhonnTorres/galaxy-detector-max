import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({ supabase: { from: vi.fn() } }));

import { formatCop, renderProductSummary, renderTotal } from '../src/comprar.js';

describe('formatCop', () => {
  it('formatea con separadores de miles', () => {
    expect(formatCop(2500000)).toBe('$2.500.000');
  });

  it('no revienta con un precio invalido', () => {
    expect(formatCop(undefined)).toBe('$0');
    expect(formatCop('abc')).toBe('$0');
  });
});

describe('renderTotal', () => {
  it('multiplica precio por cantidad', () => {
    expect(renderTotal(300000, 3)).toBe('$900.000 COP');
  });
});

describe('renderProductSummary', () => {
  it('muestra nombre, precio y stock', () => {
    const html = renderProductSummary({
      name: 'Galaxy Detector Max', price: 300000, stock: 20, images: ['a.jpg'], description: 'Detector',
    });
    expect(html).toContain('Galaxy Detector Max');
    expect(html).toContain('$300.000');
    expect(html).toContain('20 unidades disponibles');
    expect(html).toContain('a.jpg');
  });

  it('avisa cuando no queda stock', () => {
    const html = renderProductSummary({ name: 'GDM', price: 1000, stock: 0, images: [] });
    expect(html).toContain('Agotado');
  });

  it('funciona sin imagen ni descripcion', () => {
    const html = renderProductSummary({ name: 'GDM', price: 1000, stock: 5, images: [] });
    expect(html).not.toContain('<img');
    expect(html).toContain('GDM');
  });

  it('escapa los datos del producto (XSS desde el panel admin)', () => {
    const html = renderProductSummary({
      name: '<script>alert(1)</script>',
      description: '<b>malo</b>',
      price: 1000, stock: 5,
      images: ['" onerror="alert(1)'],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('onerror="alert(1)"');
  });
});
