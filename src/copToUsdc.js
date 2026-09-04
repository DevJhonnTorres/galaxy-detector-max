// Los precios del catalogo estan en COP y USDC son dolares: sin esta conversion se
// cobrarian 3.000.000 USDC por un producto de 3.000.000 COP.
// Solo el valor de partida: la tasa que manda es la que el admin guarda en el panel
// (tabla settings). Esta queda como red de seguridad si esa lectura falla.
export const COP_PER_USD = 3000;

export function copToUsdc(totalCop, tasa = COP_PER_USD) {
  return Math.round((Number(totalCop) / Number(tasa)) * 100) / 100;
}

// El paso a unidades minimas vive en monedasCripto.js (aUnidadesMinimas): cada moneda
// escala distinto y hay que hacerlo sin pasar por Number, que a 18 decimales pierde
// cifras.
