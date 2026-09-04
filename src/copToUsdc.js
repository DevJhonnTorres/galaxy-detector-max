// Los precios del catalogo estan en COP y USDC son dolares: sin esta conversion se
// cobrarian 3.000.000 USDC por un producto de 3.000.000 COP.
export const COP_PER_USD = 4000;
export const USDC_DECIMALS = 6;

export function copToUsdc(totalCop) {
  return Math.round((Number(totalCop) / COP_PER_USD) * 100) / 100;
}

// Las unidades minimas son enteras: USDC no acepta fracciones por debajo de 1e-6.
export function usdcToUnits(usdcAmount) {
  return BigInt(Math.round(Number(usdcAmount) * 10 ** USDC_DECIMALS));
}
