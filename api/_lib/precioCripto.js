import { MONEDAS } from '../../src/monedasCripto.js';
import { copToUsdc, COP_PER_USD } from '../../src/copToUsdc.js';
import { tasaCopPorUsd } from './configuracion.js';

const API_PRECIOS = 'https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd';
const CACHE_MS = 60_000;

let cache = { precio: null, momento: 0 };

// El precio de ETH se consulta al mercado en cada compra: fijarlo a mano significa
// cobrar de menos cuando sube y espantar al cliente cuando baja. Las stablecoins no
// pasan por aqui porque valen un dolar por definicion.
export async function precioEthUsd({ fetchImpl = fetch, ahora = Date.now } = {}) {
  const t = ahora();
  if (cache.precio && t - cache.momento < CACHE_MS) {
    return { precio: cache.precio };
  }

  let respuesta;
  try {
    respuesta = await fetchImpl(API_PRECIOS, { signal: AbortSignal.timeout(8000) });
  } catch (err) {
    return { error: 'No pudimos consultar el precio de ETH' };
  }

  if (!respuesta.ok) {
    return { error: 'El servicio de precios no respondio' };
  }

  const datos = await respuesta.json().catch(() => null);
  const precio = Number(datos?.ethereum?.usd);

  // Un precio ausente o absurdo se rechaza en vez de usarse: con un cero, el importe
  // a cobrar se iria a infinito; con un valor disparatado, el cliente pagaria de mas.
  if (!Number.isFinite(precio) || precio <= 0) {
    return { error: 'El precio de ETH recibido no es valido' };
  }

  cache = { precio, momento: t };
  return { precio };
}

// Devuelve cuanto de `simbolo` hay que cobrar por un total en pesos. El calculo vive
// en el servidor a proposito: si lo hiciera el navegador, bastaria con declarar un
// precio inventado de ETH para llevarse el producto por centavos.
export async function importeACobrar(totalCop, simbolo, opciones = {}) {
  const moneda = MONEDAS[simbolo];
  if (!moneda) return { error: `Moneda no soportada: ${simbolo}` };

  // La tasa sale del panel, no del codigo: cambiarla ahi tiene que cambiar lo que se
  // cobra desde la venta siguiente, sin tocar ni desplegar nada.
  const tasa = opciones.supabase ? await tasaCopPorUsd(opciones.supabase) : COP_PER_USD;
  const usd = copToUsdc(totalCop, tasa);

  if (moneda.estable) {
    return { cantidad: usd, moneda };
  }

  const { precio, error } = await precioEthUsd(opciones);
  if (error) return { error };

  // Seis cifras bastan para ETH y evitan arrastrar el ruido del flotante.
  return { cantidad: Math.ceil((usd / precio) * 1e6) / 1e6, moneda, precioUsd: precio };
}

export function limpiarCachePrecio() {
  cache = { precio: null, momento: 0 };
}
