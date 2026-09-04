// Los precios del catalogo estan en COP y USDC son dolares: sin esta conversion se
// cobrarian 3.000.000 USDC por un producto de 3.000.000 COP.
export const COP_PER_USD = 4000;

export function copToUsdc(totalCop) {
  return Math.round((Number(totalCop) / COP_PER_USD) * 100) / 100;
}

// El paso a unidades minimas vive en monedasCripto.js (aUnidadesMinimas): cada moneda
// escala distinto y hay que hacerlo sin pasar por Number, que a 18 decimales pierde
// cifras.
