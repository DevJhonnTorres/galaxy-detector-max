import { describe, it, expect } from 'vitest';
import { copToMinorUnits } from '../api/_lib/stripe.js';

describe('copToMinorUnits', () => {
  it('convierte pesos a centavos: el COP tiene dos decimales en Stripe', () => {
    expect(copToMinorUnits(300000)).toBe(30000000);
    expect(copToMinorUnits(1)).toBe(100);
  });

  it('rechaza montos que no sean enteros positivos', () => {
    expect(() => copToMinorUnits(0)).toThrow();
    expect(() => copToMinorUnits(-5)).toThrow();
    expect(() => copToMinorUnits(1000.5)).toThrow();
    expect(() => copToMinorUnits('1000')).toThrow();
  });
});
