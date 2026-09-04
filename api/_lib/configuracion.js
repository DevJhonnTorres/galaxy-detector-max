import { COP_PER_USD } from '../../src/copToUsdc.js';

// Limites de cordura. El peso ha estado entre 3.000 y 5.000 por dolar en los ultimos
// anos; algo fuera de este rango es un dedazo o un dato corrupto, y aplicarlo
// significa cobrar una fraccion del precio o un multiplo absurdo.
export const TASA_MINIMA = 100;
export const TASA_MAXIMA = 100000;

export function tasaValida(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= TASA_MINIMA && n <= TASA_MAXIMA;
}

// La tasa la fija el admin en el panel y se lee aqui en cada compra. Si la lectura
// falla se usa la del codigo en vez de tumbar la venta, pero un valor guardado que no
// pasa el filtro NO se usa: preferimos el defecto conocido a cobrar una cifra rota.
export async function tasaCopPorUsd(supabase) {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'cop_per_usd')
      .maybeSingle();

    if (error || !data) return COP_PER_USD;

    return tasaValida(data.value) ? Number(data.value) : COP_PER_USD;
  } catch {
    return COP_PER_USD;
  }
}
