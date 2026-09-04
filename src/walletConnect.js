import { usdcToUnits } from './copToUsdc.js';

// Cambiar a '0xaa36a7' para Sepolia testnet, '0x1' para mainnet
const ETHEREUM_NETWORK = '0xaa36a7'; // Sepolia
const SEPOLIA_USDC = '0x1c7D4B196Cb0C6f48759ceD837DFC6D7d57AC20C';
const MAINNET_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDC_ADDRESS = SEPOLIA_USDC; // Cambiar a MAINNET_USDC en producción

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
      params: [{ chainId: ETHEREUM_NETWORK }],
    });
    return { ok: true };
  } catch (err) {
    if (err.code === 4902) {
      // Red no está en MetaMask, intentar agregarla (Sepolia)
      if (ETHEREUM_NETWORK === '0xaa36a7') {
        return await addSepoliaNetwork();
      }
      return { error: 'Ethereum no está en tu wallet' };
    }
    return { error: 'No se pudo cambiar de red' };
  }
}

async function addSepoliaNetwork() {
  try {
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: '0xaa36a7',
          chainName: 'Sepolia Testnet',
          nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
          rpcUrls: ['https://rpc.sepolia.org'],
          blockExplorerUrls: ['https://sepolia.etherscan.io'],
        },
      ],
    });
    return { ok: true };
  } catch (err) {
    return { error: 'No se pudo agregar Sepolia a MetaMask' };
  }
}

export async function sendUSDCPayment(toAddress, usdcAmount, orderId) {
  if (!window.ethereum) {
    return { error: 'MetaMask no está instalado' };
  }

  try {
    const amountInWei = usdcToUnits(usdcAmount);

    const tx = {
      from: (await window.ethereum.request({ method: 'eth_accounts' }))[0],
      to: USDC_ADDRESS,
      data: encodeUSDCTransfer(toAddress, amountInWei),
      gas: '100000',
    };

    const txHash = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [tx],
    });

    return { txHash, orderId };
  } catch (err) {
    return { error: err.message || 'Error al enviar transacción' };
  }
}

function encodeUSDCTransfer(to, amount) {
  // Codificar manualmente: transfer(address,uint256)
  // selector = keccak256("transfer(address,uint256)") = 0xa9059cbb
  const selector = '0xa9059cbb';
  const paddedAddress = to.slice(2).padStart(64, '0');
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

    if (!response.ok) {
      const error = await response.json();
      return { error: error.message || 'Verificación fallida' };
    }

    return await response.json();
  } catch (err) {
    return { error: 'No se pudo verificar el pago' };
  }
}
