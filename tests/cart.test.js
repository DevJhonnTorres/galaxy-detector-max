import { describe, it, expect, beforeEach } from 'vitest';
import { getCart, addItem, updateQty, removeItem, clearCart, getTotal } from '../src/cart.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

describe('cart', () => {
  let storage;
  beforeEach(() => { storage = fakeStorage(); });

  it('empieza vacio', () => {
    expect(getCart(storage)).toEqual([]);
  });

  it('agrega un producto nuevo', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 2);
    expect(getCart(storage)).toEqual([{ productId: 'p1', name: 'GDM', price: 1000, qty: 2 }]);
  });

  it('suma cantidad si el producto ya estaba en el carrito', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 2);
    expect(getCart(storage)[0].qty).toBe(3);
  });

  it('actualiza la cantidad de un item', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    updateQty(storage, 'p1', 5);
    expect(getCart(storage)[0].qty).toBe(5);
  });

  it('quita el item si la cantidad es 0 o menor', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    updateQty(storage, 'p1', 0);
    expect(getCart(storage)).toEqual([]);
  });

  it('remueve un item explicitamente', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    removeItem(storage, 'p1');
    expect(getCart(storage)).toEqual([]);
  });

  it('vacia el carrito', () => {
    addItem(storage, { productId: 'p1', name: 'GDM', price: 1000 }, 1);
    clearCart(storage);
    expect(getCart(storage)).toEqual([]);
  });

  it('calcula el total', () => {
    const cart = [{ productId: 'p1', price: 1000, qty: 2 }, { productId: 'p2', price: 500, qty: 1 }];
    expect(getTotal(cart)).toBe(2500);
  });
});
