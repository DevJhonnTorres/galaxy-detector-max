import { describe, it, expect } from 'vitest';
import {
  MONEDAS,
  esMonedaValida,
  aUnidadesMinimas,
  desdeUnidadesMinimas,
  BASE_CHAIN_ID,
} from '../src/monedasCripto.js';

describe('catalogo de monedas', () => {
  it('apunta a la red Base', () => {
    expect(BASE_CHAIN_ID).toBe('0x2105');
    expect(parseInt(BASE_CHAIN_ID, 16)).toBe(8453);
  });

  // Los decimales se leyeron del contrato en Base. Cambiarlos de memoria mueve la
  // coma del importe: con DAI a 6 en vez de 18 se cobraria una billonesima parte.
  it('conserva los decimales verificados contra la red', () => {
    expect(MONEDAS.USDC.decimales).toBe(6);
    expect(MONEDAS.USDbC.decimales).toBe(6);
    expect(MONEDAS.DAI.decimales).toBe(18);
    expect(MONEDAS.ETH.decimales).toBe(18);
  });

  it('solo ETH es nativa: las demas se mueven por contrato', () => {
    expect(MONEDAS.ETH.nativa).toBe(true);
    expect(MONEDAS.ETH.contrato).toBeUndefined();
    for (const s of ['USDC', 'USDbC', 'DAI']) {
      expect(MONEDAS[s].nativa).toBe(false);
      expect(MONEDAS[s].contrato).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
  });

  it('ETH no es estable: su importe se consulta al mercado', () => {
    expect(MONEDAS.ETH.estable).toBe(false);
    expect(MONEDAS.USDC.estable).toBe(true);
  });

  it('rechaza monedas que no estan en el catalogo', () => {
    expect(esMonedaValida('USDC')).toBe(true);
    expect(esMonedaValida('DOGE')).toBe(false);
    expect(esMonedaValida('toString')).toBe(false);
  });
});

describe('aUnidadesMinimas', () => {
  it('escala segun los decimales de cada moneda, no segun una constante', () => {
    expect(aUnidadesMinimas(750, 6)).toBe(750_000_000n);
    expect(aUnidadesMinimas(750, 18)).toBe(750_000_000_000_000_000_000n);
  });

  it('no pierde cifras en importes con muchos decimales', () => {
    expect(aUnidadesMinimas('0.123456789012345678', 18)).toBe(123_456_789_012_345_678n);
  });

  it('conserva los centavos de una stablecoin', () => {
    expect(aUnidadesMinimas(3.09, 6)).toBe(3_090_000n);
  });

  it('devuelve enteros, que es lo unico que acepta la cadena', () => {
    expect(typeof aUnidadesMinimas(1.5, 18)).toBe('bigint');
  });

  it('ida y vuelta deja el mismo importe', () => {
    expect(desdeUnidadesMinimas(aUnidadesMinimas(12.34, 6), 6)).toBeCloseTo(12.34, 6);
  });
});
