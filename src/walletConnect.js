import { MONEDAS, BASE_CHAIN_ID, BASE_NETWORK, aUnidadesMinimas } from './monedasCripto.js';

export async function initializeWalletConnect() {
  if (!window.ethereum) {
    return { error: 'MetaMask no está instalado' };
  }

  try {
    const accounts = await window.ethereum.request({
      method: 'eth_requestAccounts',
    });
    return { account: accounts[0] };
  } catch (err) {
    return { error: 'No se pudo conectar la wallet' };
  }
}

export async function switchToEthereum() {
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: BASE_CHAIN_ID }],
    });
    return { ok: true };
  } catch (err) {
    // 4902: la red no esta dada de alta en la wallet. Se ofrece anadirla en vez de
    // mandar al cliente a configurarla a mano, que es donde se abandona la compra.
    if (err.code === 4902) {
      return await agregarRedBase();
    }
    return { error: 'No se pudo cambiar a la red Base' };
  }
}

async function agregarRedBase() {
  try {
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [BASE_NETWORK],
    });
    return { ok: true };
  } catch (err) {
    return { error: 'No se pudo agregar la red Base a tu wallet' };
  }
}

export async function enviarPagoCripto(toAddress, cantidad, simbolo, orderId) {
  if (!window.ethereum) {
    return { error: 'MetaMask no está instalado' };
  }

  const moneda = MONEDAS[simbolo];
  if (!moneda) {
    return { error: `Moneda no soportada: ${simbolo}` };
  }

  try {
    const unidades = aUnidadesMinimas(cantidad, moneda.decimales);
    const from = (await window.ethereum.request({ method: 'eth_accounts' }))[0];

    // ETH viaja en el campo `value` de una transaccion normal; un token se mueve
    // llamando a transfer() en su contrato. Confundirlos manda el pago al vacio.
    const tx = moneda.nativa
      ? { from, to: toAddress, value: `0x${unidades.toString(16)}` }
      : {
          from,
          to: moneda.contrato,
          data: codificarTransfer(toAddress, unidades),
        };

    const txHash = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [tx],
    });

    return { txHash, orderId };
  } catch (err) {
    if (err.code === 4001) {
      return { error: 'Cancelaste el pago en la wallet' };
    }
    return { error: err.message || 'Error al enviar transacción' };
  }
}

function codificarTransfer(to, amount) {
  // transfer(address,uint256) -> selector keccak256 = 0xa9059cbb
  const selector = '0xa9059cbb';
  const paddedAddress = to.slice(2).toLowerCase().padStart(64, '0');
  const paddedAmount = amount.toString(16).padStart(64, '0');
  return selector + paddedAddress + paddedAmount;
}

// Modo prueba: firma un mensaje en vez de transferir. No mueve fondos ni cuesta gas,
// asi que sirve para probar el flujo con la wallet vacia. El servidor decide si lo
// acepta; aqui no se puede activar solo.
export async function signTestPayment(orderId, account) {
  if (!window.ethereum) {
    return { error: 'MetaMask no está instalado' };
  }
  try {
    const message = testPaymentMessage(orderId);
    const signature = await window.ethereum.request({
      method: 'personal_sign',
      params: [message, account],
    });
    return { signature };
  } catch (err) {
    return { error: err.message || 'No se pudo firmar' };
  }
}

export function testPaymentMessage(orderId) {
  return `Galaxy Detector Max\nPrueba de pago (no transfiere fondos)\nPedido: ${orderId}`;
}

export async function verifyEthereumPayment(payload) {
  try {
    const response = await fetch('/api/verify-ethereum-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const cuerpo = await response.json().catch(() => ({}));

    if (response.status === 202) {
      return { pending: true };
    }
    if (!response.ok) {
      return { error: cuerpo.message || cuerpo.error || 'Verificación fallida' };
    }

    return cuerpo;
  } catch (err) {
    return { error: 'No se pudo verificar el pago' };
  }
}

// La transaccion tarda en entrar a un bloque (~12s en Sepolia), asi que preguntar una
// sola vez la da por perdida siempre. Se reintenta hasta que la red la confirme.
export async function esperarConfirmacion(payload, { intentos = 24, esperaMs = 5000, onEspera } = {}) {
  for (let i = 0; i < intentos; i += 1) {
    const resultado = await verifyEthereumPayment(payload);
    if (!resultado.pending) return resultado;

    onEspera?.(i + 1, intentos);
    await new Promise((resolve) => setTimeout(resolve, esperaMs));
  }
  return { error: 'La red no confirmo la transaccion a tiempo' };
}
