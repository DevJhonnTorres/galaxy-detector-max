import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({ supabase: { from: vi.fn() } }));

import { findProductSchema, syncPrice } from '../src/productSchema.js';

function fakeDoc(bloques) {
  return {
    querySelectorAll: () => bloques.map((texto) => ({ textContent: texto })),
  };
}

const PRODUCTO = JSON.stringify({
  '@type': 'Product', name: 'Galaxy Detector',
  offers: { '@type': 'Offer', priceCurrency: 'COP', price: '300000' },
});

describe('findProductSchema', () => {
  it('encuentra el bloque de producto entre varios', () => {
    const doc = fakeDoc([JSON.stringify({ '@type': 'Organization' }), PRODUCTO]);
    expect(findProductSchema(doc).datos['@type']).toBe('Product');
  });

  it('ignora un bloque con JSON invalido en vez de fallar', () => {
    const doc = fakeDoc(['{ esto no es json', PRODUCTO]);
    expect(findProductSchema(doc)).not.toBeNull();
  });

  it('devuelve null si no hay producto', () => {
    expect(findProductSchema(fakeDoc([JSON.stringify({ '@type': 'Organization' })]))).toBeNull();
  });

  it('ignora un Product sin offers, que no es lo que hay que sincronizar', () => {
    expect(findProductSchema(fakeDoc([JSON.stringify({ '@type': 'Product' })]))).toBeNull();
  });
});

describe('syncPrice', () => {
  it('reescribe el precio cuando difiere del de la base', () => {
    const entrada = findProductSchema(fakeDoc([PRODUCTO]));
    expect(syncPrice(entrada, 450000)).toBe(true);
    expect(JSON.parse(entrada.bloque.textContent).offers.price).toBe('450000');
  });

  it('no toca nada si el precio ya coincide', () => {
    const entrada = findProductSchema(fakeDoc([PRODUCTO]));
    expect(syncPrice(entrada, 300000)).toBe(false);
  });

  it('redondea, porque schema.org no admite decimales sueltos en COP', () => {
    const entrada = findProductSchema(fakeDoc([PRODUCTO]));
    syncPrice(entrada, 299999.6);
    expect(JSON.parse(entrada.bloque.textContent).offers.price).toBe('300000');
  });

  it('deja el precio estatico intacto ante un valor invalido', () => {
    const entrada = findProductSchema(fakeDoc([PRODUCTO]));
    expect(syncPrice(entrada, 0)).toBe(false);
    expect(syncPrice(entrada, NaN)).toBe(false);
    expect(syncPrice(null, 1000)).toBe(false);
    expect(JSON.parse(entrada.bloque.textContent).offers.price).toBe('300000');
  });
});
