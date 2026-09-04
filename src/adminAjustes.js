import { supabase } from './supabase-client.js';
import { copToUsdc, COP_PER_USD } from './copToUsdc.js';

export const TASA_MINIMA = 100;
export const TASA_MAXIMA = 100000;

export function validarTasa(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return { ok: false, error: 'Escribe un numero' };
  if (n < TASA_MINIMA || n > TASA_MAXIMA) {
    return { ok: false, error: `La tasa debe estar entre ${TASA_MINIMA} y ${TASA_MAXIMA}` };
  }
  return { ok: true, tasa: n };
}

export async function leerTasa(cliente = supabase) {
  const { data, error } = await cliente
    .from('settings')
    .select('value')
    .eq('key', 'cop_per_usd')
    .maybeSingle();

  if (error || !data) return COP_PER_USD;
  const { ok, tasa } = validarTasa(data.value);
  return ok ? tasa : COP_PER_USD;
}

export async function guardarTasa(tasa, cliente = supabase) {
  const { ok, error } = validarTasa(tasa);
  if (!ok) return { error };

  const { error: dbError } = await cliente
    .from('settings')
    .upsert({ key: 'cop_per_usd', value: String(tasa), updated_at: new Date().toISOString() });

  if (dbError) return { error: `No se pudo guardar: ${dbError.message}` };
  return { ok: true };
}

export async function mountAjustesPage(root = document, cliente = supabase) {
  const form = root.querySelector('#tasaForm');
  if (!form) return;

  const input = root.querySelector('#tasaCop');
  const msg = root.querySelector('#tasaMsg');
  const precioEl = root.querySelector('#ajustePrecio');
  const usdEl = root.querySelector('#ajusteUsd');

  const { data: producto } = await cliente
    .from('products')
    .select('price')
    .eq('active', true)
    .order('created_at')
    .limit(1)
    .maybeSingle();

  const precio = producto?.price ?? 0;
  if (precioEl) precioEl.textContent = `$${precio.toLocaleString('es-CO')} COP`;

  // Que se vea el efecto antes de guardar: subir la tasa baja los dolares cobrados, y
  // esa direccion sorprende a casi todo el mundo la primera vez.
  const previsualizar = () => {
    const { ok, tasa } = validarTasa(input.value);
    if (usdEl) usdEl.textContent = ok ? `${copToUsdc(precio, tasa)} USD` : '—';
  };

  input.value = await leerTasa(cliente);
  previsualizar();
  input.addEventListener('input', previsualizar);

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    msg.textContent = 'Guardando...';

    const { ok, error } = await guardarTasa(input.value, cliente);
    msg.textContent = ok
      ? `Guardado. Las compras nuevas se cobraran a ${input.value} COP por dolar.`
      : error;
  });
}
