import { describe, it, expect } from 'vitest';
import { buildOrderFromCart } from '../api/_lib/orderPricing.js';

const productsById = {
  p1: { name: 'Galaxy Detector Max', price: 2500000, stock: 5, active: true },
  p2: { name: 'Bobina extra', price: 300000, stock: 0, active: true },
  p3: { name: 'Descontinuado', price: 100000, stock: 10, active: false },
};

describe('buildOrderFromCart', () => {
  it('calcula el total correctamente para items validos', () => {
    const result = buildOrderFromCart([{ productId: 'p1', qty: 2 }], productsById);
    expect(result.ok).toBe(true);
    expect(result.total).toBe(5000000);
    expect(result.items).toEqual([
      { productId: 'p1', name: 'Galaxy Detector Max', price: 2500000, qty: 2 },
    ]);
  });

  it('rechaza carrito vacio', () => {
    const result = buildOrderFromCart([], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('EMPTY_CART');
  });

  it('rechaza producto inexistente', () => {
    const result = buildOrderFromCart([{ productId: 'no-existe', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('PRODUCT_NOT_FOUND');
  });

  it('rechaza producto inactivo', () => {
    const result = buildOrderFromCart([{ productId: 'p3', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('PRODUCT_INACTIVE');
  });

  it('rechaza stock insuficiente', () => {
    const result = buildOrderFromCart([{ productId: 'p2', qty: 1 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('INSUFFICIENT_STOCK');
  });

  it('rechaza cantidad invalida', () => {
    const result = buildOrderFromCart([{ productId: 'p1', qty: 0 }], productsById);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('INVALID_QTY');
  });

  it('agrupa lineas duplicadas del mismo producto y valida el stock contra el total', () => {
    // Cada linea pasaria la validacion por separado (5 <= 5), pero juntas son 10.
    const result = buildOrderFromCart(
      [{ productId: 'p1', qty: 5 }, { productId: 'p1', qty: 5 }],
      productsById
    );
    expect(result.ok).toBe(false);
    expect(result.error).toBe('INSUFFICIENT_STOCK');
  });

  it('suma las cantidades duplicadas en un solo item cuando si hay stock', () => {
    const result = buildOrderFromCart(
      [{ productId: 'p1', qty: 2 }, { productId: 'p1', qty: 1 }],
      productsById
    );
    expect(result.ok).toBe(true);
    expect(result.items).toEqual([
      { productId: 'p1', name: 'Galaxy Detector Max', price: 2500000, qty: 3 },
    ]);
    expect(result.total).toBe(7500000);
  });

  it('suma correctamente varios items distintos', () => {
    const result = buildOrderFromCart(
      [{ productId: 'p1', qty: 1 }],
      { p1: { name: 'X', price: 1000, stock: 5, active: true } }
    );
    expect(result.total).toBe(1000);
  });
});
