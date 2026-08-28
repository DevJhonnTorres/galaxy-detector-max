import { describe, it, expect, afterEach } from 'vitest';
import { getUsdCopRate, copToUsdc } from '../api/_lib/currency.js';

const originalRate = process.env.USD_COP_RATE;
afterEach(() => {
  if (originalRate === undefined) delete process.env.USD_COP_RATE;
  else process.env.USD_COP_RATE = originalRate;
});

describe('getUsdCopRate', () => {
  it('lee la tasa de la variable de entorno', () => {
    process.env.USD_COP_RATE = '4200';
    expect(getUsdCopRate()).toBe(4200);
  });

  it('falla si no esta configurada en vez de adivinar una tasa', () => {
    delete process.env.USD_COP_RATE;
    expect(() => getUsdCopRate()).toThrow(/USD_COP_RATE/);
  });

  it('falla si la tasa no es un numero positivo', () => {
    process.env.USD_COP_RATE = '0';
    expect(() => getUsdCopRate()).toThrow(/USD_COP_RATE/);
    process.env.USD_COP_RATE = 'abc';
    expect(() => getUsdCopRate()).toThrow(/USD_COP_RATE/);
  });
});

describe('copToUsdc', () => {
  it('convierte pesos a USDC con dos decimales', () => {
    expect(copToUsdc(400000, 4000)).toBe('100.00');
  });

  it('redondea hacia arriba para no cobrar de menos', () => {
    // 300000 / 4000 = 75.0 exacto; 300001 obliga a subir el ultimo centavo.
    expect(copToUsdc(300001, 4000)).toBe('75.01');
    expect(copToUsdc(1, 4000)).toBe('0.01');
  });

  it('rechaza totales invalidos', () => {
    expect(() => copToUsdc(0, 4000)).toThrow();
    expect(() => copToUsdc(-100, 4000)).toThrow();
  });
});
