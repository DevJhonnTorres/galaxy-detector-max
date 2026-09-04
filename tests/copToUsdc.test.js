import { describe, it, expect } from 'vitest';
import { copToUsdc, COP_PER_USD } from '../src/copToUsdc.js';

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

