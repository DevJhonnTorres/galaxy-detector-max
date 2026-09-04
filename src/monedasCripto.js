// Monedas aceptadas en Base (chainId 8453). Base se eligio por el gas: en Ethereum
// mainnet una transferencia cuesta varios dolares y espanta compras; aqui son centavos.
//
// Cada direccion y sus decimales se leyeron del contrato en la red antes de entrar
// aqui: una direccion equivocada manda el dinero del cliente a un sitio del que no
// vuelve. No agregues una moneda sin comprobar symbol() y decimals() contra Base.
export const BASE_CHAIN_ID = '0x2105'; // 8453

export const BASE_NETWORK = {
  chainId: BASE_CHAIN_ID,
  chainName: 'Base',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://mainnet.base.org'],
  blockExplorerUrls: ['https://basescan.org'],
};

export const MONEDAS = {
  ETH: {
    simbolo: 'ETH',
    nombre: 'Ethereum',
    nativa: true,
    decimales: 18,
    // El precio flota, asi que el importe se calcula contra el mercado en cada compra.
    estable: false,
  },
  USDC: {
    simbolo: 'USDC',
    nombre: 'USD Coin',
    nativa: false,
    contrato: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimales: 6,
    estable: true,
  },
  USDbC: {
    simbolo: 'USDbC',
    nombre: 'USD Base Coin',
    nativa: false,
    contrato: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA',
    decimales: 6,
    estable: true,
  },
  DAI: {
    simbolo: 'DAI',
    nombre: 'Dai',
    nativa: false,
    contrato: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb',
    // 18, no 6 como las demas: dar por hecho que toda stablecoin usa 6 cobraria
    // un billon de veces de menos.
    decimales: 18,
    estable: true,
  },
};

export function esMonedaValida(simbolo) {
  return Object.hasOwn(MONEDAS, simbolo);
}

export function monedasDisponibles() {
  return Object.values(MONEDAS);
}

// Cada moneda escala distinto, asi que el factor sale del catalogo y no de una
// constante suelta.
//
// El importe se recorre como texto y nunca se pasa por Number: un double solo guarda
// unos 15 digitos significativos, y los 18 decimales de ETH no caben. Convertirlo
// perderia las ultimas cifras, que aqui son dinero.
export function aUnidadesMinimas(cantidad, decimales) {
  let texto = typeof cantidad === 'string' ? cantidad.trim() : String(cantidad);

  // Un numero muy pequeno se imprime como 1e-7: hay que desplegarlo antes de partirlo.
  if (/e/i.test(texto)) texto = Number(texto).toFixed(decimales);

  const negativo = texto.startsWith('-');
  if (negativo) texto = texto.slice(1);

  const [entera = '0', fraccion = ''] = texto.split('.');
  const ajustada = fraccion.slice(0, decimales).padEnd(decimales, '0');
  const unidades = BigInt((entera || '0') + ajustada);

  return negativo ? -unidades : unidades;
}

export function desdeUnidadesMinimas(unidades, decimales) {
  return Number(unidades) / 10 ** decimales;
}
