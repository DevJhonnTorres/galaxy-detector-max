// El SDK de Base pesa bastante y solo hace falta si el cliente elige pagar con USDC.
// Se carga bajo demanda para no penalizar a quien paga con Mercado Pago.
let sdkPromise = null;

export function loadBasePaySdk() {
  if (!sdkPromise) sdkPromise = import('https://esm.sh/@base-org/account@2');
  return sdkPromise;
}

export async function payWithBase({ amount, to, testnet }) {
  const { pay } = await loadBasePaySdk();
  const result = await pay({ amount, to, testnet });
  return result.id;
}

// La transferencia tarda unos segundos en confirmarse en la cadena. El servidor es
// quien la verifica; aqui solo se pregunta hasta que deje de estar pendiente.
export async function waitForConfirmation({ orderId, txId, fetchImpl = fetch, attempts = 20, delayMs = 3000, sleep }) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await fetchImpl('/api/confirm-base-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, txId }),
    });

    if (!response.ok) {
      const detalle = await response.json().catch(() => ({}));
      return { status: 'error', message: detalle.message || `Error ${response.status}` };
    }

    const result = await response.json();
    if (result.status !== 'pending') return result;

    await wait(delayMs);
  }

  // El pago puede confirmarse igual mas tarde: la pagina de estado del pedido es la
  // fuente de verdad, asi que no se declara fallido.
  return { status: 'pending' };
}
