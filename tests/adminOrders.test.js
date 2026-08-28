import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/firebase-client.js', () => ({
  db: { mock: true },
}));

import { renderOrderRow, renderOrdersTable, renderOrderDetail, filterOrdersByStatus } from '../src/adminOrders.js';

describe('renderOrderRow', () => {
  it('muestra cliente, estado, total y un boton de detalle', () => {
    const html = renderOrderRow({ id: 'order-1', customer: { nombre: 'Ana' }, status: 'paid', total: 2500000 });
    expect(html).toContain('Ana');
    expect(html).toContain('paid');
    expect(html).toContain('2.500.000');
    expect(html).toContain('class="ver-detalle" data-id="order-1"');
  });
});

describe('renderOrdersTable', () => {
  it('muestra mensaje si no hay pedidos', () => {
    expect(renderOrdersTable([])).toContain('No hay pedidos');
  });

  it('renderiza una fila por pedido', () => {
    const html = renderOrdersTable([
      { id: 'order-1', customer: { nombre: 'Ana' }, status: 'paid', total: 1000 },
      { id: 'order-2', customer: { nombre: 'Luis' }, status: 'pending', total: 2000 },
    ]);
    expect(html).toContain('order-1');
    expect(html).toContain('order-2');
  });
});

describe('renderOrderDetail', () => {
  it('muestra los items, el cliente y la direccion de envio', () => {
    const html = renderOrderDetail({
      id: 'order-1',
      items: [{ name: 'GDM', qty: 2, price: 1000 }],
      customer: { nombre: 'Ana', telefono: '300', correo: 'ana@example.com' },
      shipping: { direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima', codigoPostal: '730001' },
    });
    expect(html).toContain('ana@example.com');
    expect(html).toContain('Calle 1');
    expect(html).toContain('Ibague');
    expect(html).toContain('GDM');
  });
});

describe('filterOrdersByStatus', () => {
  const orders = [
    { id: '1', status: 'paid' },
    { id: '2', status: 'pending' },
    { id: '3', status: 'paid' },
  ];

  it('devuelve todos los pedidos si el filtro es "todos"', () => {
    expect(filterOrdersByStatus(orders, 'todos')).toHaveLength(3);
  });

  it('filtra por estado especifico', () => {
    const result = filterOrdersByStatus(orders, 'paid');
    expect(result).toHaveLength(2);
    expect(result.every((o) => o.status === 'paid')).toBe(true);
  });
});
