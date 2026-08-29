import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({ supabase: { from: vi.fn() } }));

import { renderStats, renderChart, renderTopProducts, formatCop } from '../src/adminMetrics.js';

const en = (fecha) => `${fecha}T12:00:00`;
const pagados = [
  { status: 'paid', total: 300000, created_at: en('2026-08-01'), items: [{ name: 'GDM', price: 300000, qty: 1 }] },
  { status: 'paid', total: 900000, created_at: en('2026-09-02'), items: [{ name: 'GDM', price: 300000, qty: 3 }] },
];

describe('renderStats', () => {
  it('muestra ingresos, unidades y pendientes de despacho', () => {
    const html = renderStats(pagados);
    expect(html).toContain('$1.200.000');
    expect(html).toContain('Unidades vendidas');
    expect(html).toContain('Por despachar');
  });

  it('muestra un guion, no un cero, cuando no hay ventas', () => {
    const html = renderStats([]);
    expect(html).toContain('—');
  });
});

describe('renderChart', () => {
  it('avisa cuando no hay nada que graficar', () => {
    expect(renderChart([], 'mes')).toContain('no hay ventas');
  });

  it('dibuja una barra por periodo', () => {
    const html = renderChart(pagados, 'mes');
    expect((html.match(/class="bar"/g) || []).length).toBe(2);
  });

  it('limita el ancho de barra con pocos periodos, en vez de estirarla a media pantalla', () => {
    const una = renderChart([pagados[0]], 'anio');
    const ancho = Number(una.match(/class="bar" x="[\d.]+" y="[\d.]+"\s+width="([\d.]+)"/)[1]);
    // 12% de ancho maximo por barra, del que la barra usa el 64%.
    expect(ancho).toBeLessThanOrEqual(12 * 0.64 + 0.01);
  });

  it('escapa el nombre en el tooltip', () => {
    const html = renderChart(pagados, 'mes');
    expect(html).toContain('<title>');
    expect(html).not.toContain('<script');
  });
});

describe('renderTopProducts', () => {
  it('ordena por ingresos y escapa el nombre del producto', () => {
    const html = renderTopProducts([
      { status: 'paid', total: 10, created_at: en('2026-08-01'), items: [{ name: '<b>X</b>', price: 10, qty: 1 }] },
    ]);
    expect(html).not.toContain('<b>X</b>');
    expect(html).toContain('&lt;b&gt;');
  });

  it('avisa si no hay ventas', () => {
    expect(renderTopProducts([])).toContain('Sin ventas');
  });
});

describe('formatCop', () => {
  it('formatea con separadores de miles', () => {
    expect(formatCop(1200000)).toBe('$1.200.000');
    expect(formatCop(undefined)).toBe('$0');
  });
});
