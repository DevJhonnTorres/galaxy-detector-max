// La URL publica se deduce de la propia peticion: olvidar SITE_URL devolvia al
// cliente a localhost despues de pagar. SITE_URL queda como anulacion explicita
// para cuando haya dominio propio.
export function resolveSiteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');

  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
  if (host) {
    const proto = req.headers['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  return 'http://localhost:3000';
}
