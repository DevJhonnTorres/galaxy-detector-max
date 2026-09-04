import { describe, it, expect } from 'vitest';
import { copToUsdc, COP_PER_USD } from '../src/copToUsdc.js';

describe('copToUsdc', () => {
  it('convierte el precio del catalogo a dolares', () => {
    expect(copToUsdc(3_000_000, 4000)).toBe(750);
  });

  it('no devuelve el importe en COP sin convertir', () => {
    expect(copToUsdc(3_000_000)).not.toBe(3_000_000);
  });

  it('redondea a centavos', () => {
    expect(copToUsdc(12_345, 4000)).toBe(3.09);
  });

  it('usa la tasa que recibe, no una fija', () => {
    expect(copToUsdc(4000, 4000)).toBe(1);
    expect(copToUsdc(3140, 3140)).toBe(1);
  });

  it('sin tasa explicita cae en la de partida', () => {
    expect(copToUsdc(COP_PER_USD)).toBe(1);
  });
});

