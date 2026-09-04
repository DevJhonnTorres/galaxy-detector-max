import { describe, it, expect } from 'vitest';
import { copToUsdc, usdcToUnits, COP_PER_USD } from '../src/copToUsdc.js';

describe('copToUsdc', () => {
  it('convierte el precio del catalogo a dolares', () => {
    expect(copToUsdc(3_000_000)).toBe(750);
  });

  it('no devuelve el importe en COP sin convertir', () => {
    expect(copToUsdc(3_000_000)).not.toBe(3_000_000);
  });

  it('redondea a centavos', () => {
    expect(copToUsdc(12_345)).toBe(3.09);
  });

  it('usa la tasa configurada', () => {
    expect(copToUsdc(COP_PER_USD)).toBe(1);
  });
});

describe('usdcToUnits', () => {
  it('escala a las 6 cifras decimales del contrato', () => {
    expect(usdcToUnits(750)).toBe(750_000_000n);
  });

  it('conserva los centavos', () => {
    expect(usdcToUnits(3.09)).toBe(3_090_000n);
  });

  it('devuelve un entero, que es lo unico que acepta el contrato', () => {
    expect(usdcToUnits(0.000001)).toBe(1n);
  });
});
