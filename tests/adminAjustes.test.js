import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({
  supabase: { from: vi.fn() },
}));

import { validarTasa, leerTasa, guardarTasa } from '../src/adminAjustes.js';
import { copToUsdc, COP_PER_USD } from '../src/copToUsdc.js';

function clienteConTasa(value) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: value === null ? null : { value } }) }),
      }),
    }),
  };
}

describe('validarTasa', () => {
  it('acepta una tasa de mercado', () => {
    expect(validarTasa(4500)).toEqual({ ok: true, tasa: 4500 });
    expect(validarTasa('3140').ok).toBe(true);
  });

  // Un cero hace infinito el importe a cobrar y un negativo lo invierte: el pedido se
  // saldaria con nada. Por eso no se guardan, ni siquiera si el admin insiste.
  it('rechaza cero y negativos', () => {
    expect(validarTasa(0).ok).toBe(false);
    expect(validarTasa(-4500).ok).toBe(false);
  });

  it('rechaza lo que no es un numero', () => {
    for (const malo of ['', 'gratis', null, undefined, NaN, Infinity]) {
      expect(validarTasa(malo).ok).toBe(false);
    }
  });

  it('rechaza cifras fuera de todo rango razonable', () => {
    expect(validarTasa(5).ok).toBe(false);
    expect(validarTasa(9_999_999).ok).toBe(false);
  });
});

describe('leerTasa', () => {
  it('devuelve la tasa guardada por el admin', async () => {
    expect(await leerTasa(clienteConTasa('3900'))).toBe(3900);
  });

  it('cae en la del codigo si no hay nada guardado', async () => {
    expect(await leerTasa(clienteConTasa(null))).toBe(COP_PER_USD);
  });

  // Un valor corrupto en la base no puede convertirse en un cobro roto: se ignora y
  // se usa el conocido, que como mucho cobra de mas o de menos, pero cobra.
  it('ignora un valor guardado que no pasa el filtro', async () => {
    expect(await leerTasa(clienteConTasa('0'))).toBe(COP_PER_USD);
    expect(await leerTasa(clienteConTasa('basura'))).toBe(COP_PER_USD);
  });
});

describe('guardarTasa', () => {
  it('no escribe una tasa invalida', async () => {
    const upsert = vi.fn();
    const { error } = await guardarTasa(0, { from: () => ({ upsert }) });

    expect(error).toBeTruthy();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('guarda como texto la tasa valida', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const { ok } = await guardarTasa(4200, { from: () => ({ upsert }) });

    expect(ok).toBe(true);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ key: 'cop_per_usd', value: '4200' }));
  });
});

describe('efecto de la tasa sobre lo que se cobra', () => {
  // La direccion sorprende: subir la tasa NO sube el precio en dolares, lo baja.
  it('una tasa mas alta cobra menos dolares por el mismo producto', () => {
    const precio = 3_000_000;
    expect(copToUsdc(precio, 3140)).toBeGreaterThan(copToUsdc(precio, 4500));
  });

  it('cambiar la tasa cambia el importe sin tocar el precio en pesos', () => {
    expect(copToUsdc(3_000_000, 4500)).toBeCloseTo(666.67, 1);
    expect(copToUsdc(3_000_000, 3140)).toBeCloseTo(955.41, 1);
  });
});
