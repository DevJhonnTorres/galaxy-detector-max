import { getPaymentStatus } from '@base-org/account';

const ETH_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export function isValidTxHash(value) {
  return typeof value === 'string' && TX_HASH.test(value);
}

export function getBasePayConfig() {
  const recipient = process.env.BASE_PAY_RECIPIENT;
  if (!recipient) {
    throw new Error('BASE_PAY_RECIPIENT no esta configurado (tu direccion de Base que recibe los USDC)');
  }
  if (!ETH_ADDRESS.test(recipient)) {
    throw new Error('BASE_PAY_RECIPIENT no es una direccion valida (debe ser 0x + 40 caracteres hex)');
  }
  // Se exige decir "false" explicitamente para cobrar dinero real: un despliegue al
  // que se le olvido la variable cobra en la red de prueba, no en mainnet.
  return { recipient, testnet: process.env.BASE_PAY_TESTNET !== 'false' };
}

// El monto y el destinatario salen del pedido guardado en la base, nunca del navegador.
// El SDK compara ambos contra la transferencia de USDC que ocurrio onchain, asi que un
// cliente que invente un hash ajeno o pague de menos no supera esta verificacion.
export async function verifyBasePayment({ txId, expectedAmount }) {
  const { recipient, testnet } = getBasePayConfig();
  return getPaymentStatus({
    id: txId,
    expectedPayment: { amount: expectedAmount, recipient },
    testnet,
  });
}
