// Modo prueba: da por pagada una orden con solo una firma, sin transferencia. Existe
// para probar el flujo con la wallet vacia, y por eso mismo es un agujero si queda
// encendido de cara al publico: cualquiera podria saldar su pedido gratis.
//
// De ahi los dos candados. El primero es explicito: hay que encender la variable a
// mano, y ausente significa apagado. El segundo es una red de seguridad: en mainnet
// no se enciende ni queriendo, para que un .env copiado de testnet a produccion no
// se lleve el agujero consigo.
// Lista blanca, no lista negra: una red desconocida se trata como red con dinero de
// verdad. Al reves, cada red nueva (Base lo fue) abriria el agujero hasta que alguien
// se acordara de anadirla a la lista de prohibidas.
const REDES_DE_PRUEBA = new Set(['sepolia', 'base-sepolia', 'goerli', 'holesky']);

export function enModoPrueba() {
  // Sin configurar se asume produccion: si nadie dijo que esto es una testnet, no lo es.
  const red = process.env.ETHEREUM_NETWORK || 'base';
  if (!REDES_DE_PRUEBA.has(red)) return false;
  return process.env.ETHEREUM_TEST_MODE === 'true';
}

export function mensajeDePrueba(orderId) {
  return `Galaxy Detector Max\nPrueba de pago (no transfiere fondos)\nPedido: ${orderId}`;
}
