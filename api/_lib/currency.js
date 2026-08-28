// Los precios del catalogo estan en pesos colombianos; Base Pay cobra en USDC (~USD).
// La tasa vive en una variable de entorno que el dueño actualiza a mano: una tasa fija
// no puede fallar a mitad de un checkout, a diferencia de una API externa de cambio.
export function getUsdCopRate() {
  const raw = process.env.USD_COP_RATE;
  const rate = Number(raw);
  if (!raw || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('USD_COP_RATE no esta configurado (pesos por dolar, ej. 4000)');
  }
  return rate;
}

export function copToUsdc(totalCop, rate = getUsdCopRate()) {
  if (!Number.isFinite(totalCop) || totalCop <= 0) {
    throw new Error('El total en COP debe ser un numero positivo');
  }
  // Redondeo hacia arriba a 2 decimales: el redondeo nunca deja al vendedor cobrando
  // de menos. USDC admite 6 decimales, asi que 2 siempre es representable exacto.
  return (Math.ceil((totalCop / rate) * 100) / 100).toFixed(2);
}
