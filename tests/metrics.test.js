import { describe, it, expect } from 'vitest';
import { onlyPaid, summarize, salesSeries, labelForPeriod, topProducts } from '../src/metrics.js';

// Mediodia local para que agrupar por dia no dependa de la zona horaria del CI.
const en = (fecha) => `${fecha}T12:00:00`;

const pedidos = [
  { status: 'paid',     total: 300000, created_at: en('2026-08-01'), items: [{ name: 'GDM', price: 300000, qty: 1 }] },
  { status: 'paid',     total: 600000, created_at: en('2026-08-01'), items: [{ name: 'GDM', price: 300000, qty: 2 }] },
  { status: 'paid',     total: 300000, created_at: en('2026-08-15'), items: [{ name: 'Bobina', price: 300000, qty: 1 }] },
  { status: 'paid',     total: 900000, created_at: en('2026-09-02'), items: [{ name: 'GDM', price: 300000, qty: 3 }] },
  { status: 'paid',     total: 300000, created_at: en('2025-12-10'), items: [{ name: 'GDM', price: 300000, qty: 1 }] },
  { status: 'pending',  total: 999999, created_at: en('2026-09-03'), items: [{ name: 'GDM', price: 999999, qty: 1 }] },
  { status: 'rejected', total: 888888, created_at: en('2026-09-03'), items: [{ name: 'GDM', price: 888888, qty: 1 }] },
];

describe('onlyPaid', () => {
  it('descarta todo lo que no sea un pago confirmado', () => {
    expect(onlyPaid(pedidos)).toHaveLength(5);
    expect(onlyPaid(pedidos).every((o) => o.status === 'paid')).toBe(true);
  });
});

describe('summarize', () => {
  const s = summarize(pedidos);

  it('suma ingresos solo de los pedidos pagados', () => {
    // Un pendiente de 999.999 no es dinero recibido.
    expect(s.ingresos).toBe(2400000);
    expect(s.pedidosPagados).toBe(5);
    expect(s.pedidosTotales).toBe(7);
  });

  it('cuenta unidades vendidas, no lineas de pedido', () => {
    expect(s.unidades).toBe(8);
  });

  it('calcula el ticket promedio', () => {
    expect(s.ticketPromedio).toBe(480000);
  });

  it('devuelve null y no cero cuando no hay ventas', () => {
    expect(summarize([]).ticketPromedio).toBeNull();
    expect(summarize([]).ingresos).toBe(0);
  });

  it('cuenta los pagados que aun no tienen guia', () => {
    expect(s.porDespachar).toBe(5);
    const conGuia = [{ status: 'paid', total: 1, created_at: en('2026-08-01'), items: [], shipped_at: en('2026-08-02') }];
    expect(summarize(conGuia).porDespachar).toBe(0);
  });

  it('no revienta con una lista vacia o campos ausentes', () => {
    expect(() => summarize([])).not.toThrow();
    expect(() => summarize([{ status: 'paid' }])).not.toThrow();
  });
});

describe('salesSeries', () => {
  it('agrupa por dia sumando los pedidos del mismo dia', () => {
    const serie = salesSeries(pedidos, 'dia', 0);
    const primero = serie.find((p) => p.periodo === '2026-08-01');
    expect(primero.ingresos).toBe(900000);
    expect(primero.pedidos).toBe(2);
  });

  it('agrupa por mes', () => {
    const serie = salesSeries(pedidos, 'mes', 0);
    expect(serie.find((p) => p.periodo === '2026-08').ingresos).toBe(1200000);
    expect(serie.find((p) => p.periodo === '2026-09').ingresos).toBe(900000);
  });

  it('agrupa por anio', () => {
    const serie = salesSeries(pedidos, 'anio', 0);
    expect(serie.find((p) => p.periodo === '2025').ingresos).toBe(300000);
    expect(serie.find((p) => p.periodo === '2026').ingresos).toBe(2100000);
  });

  it('devuelve la serie en orden cronologico', () => {
    const serie = salesSeries(pedidos, 'mes', 0);
    const periodos = serie.map((p) => p.periodo);
    expect(periodos).toEqual([...periodos].sort());
  });

  it('recorta a los ultimos periodos, que son los que interesan', () => {
    const serie = salesSeries(pedidos, 'mes', 2);
    expect(serie).toHaveLength(2);
    expect(serie[serie.length - 1].periodo).toBe('2026-09');
  });

  it('ignora fechas invalidas en vez de romper la grafica', () => {
    const serie = salesSeries([{ status: 'paid', total: 100, created_at: 'no-es-fecha', items: [] }], 'dia', 0);
    expect(serie).toEqual([]);
  });

  it('devuelve serie vacia sin pedidos', () => {
    expect(salesSeries([], 'mes')).toEqual([]);
  });
});

describe('labelForPeriod', () => {
  it('abrevia segun la granularidad', () => {
    expect(labelForPeriod('2026-08-15', 'dia')).toBe('15/08');
    expect(labelForPeriod('2026-08', 'mes')).toBe('ago 26');
    expect(labelForPeriod('2026', 'anio')).toBe('2026');
  });
});

describe('topProducts', () => {
  it('ordena por ingresos y acumula unidades del mismo producto', () => {
    const top = topProducts(pedidos);
    expect(top[0].name).toBe('GDM');
    expect(top[0].unidades).toBe(7);
    expect(top[0].ingresos).toBe(2100000);
    expect(top[1].name).toBe('Bobina');
  });

  it('no cuenta productos de pedidos sin pagar', () => {
    const soloPendiente = [{ status: 'pending', total: 1, created_at: en('2026-08-01'), items: [{ name: 'X', price: 1, qty: 1 }] }];
    expect(topProducts(soloPendiente)).toEqual([]);
  });
});
