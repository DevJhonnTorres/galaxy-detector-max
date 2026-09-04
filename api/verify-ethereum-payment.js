import { ethers } from 'ethers';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { copToUsdc, usdcToUnits, USDC_DECIMALS } from '../src/copToUsdc.js';
import { enModoPrueba, mensajeDePrueba } from './_lib/ethereumTestMode.js';

// Configuración por red
const ETHEREUM_NETWORK = process.env.ETHEREUM_NETWORK || 'sepolia';
const ETHEREUM_RPC = process.env.ETHEREUM_RPC_URL;
const COMPANY_WALLET = process.env.COMPANY_ETHEREUM_WALLET;
const USDC_ADDRESS = process.env.USDC_ADDRESS;

const NETWORK_CONFIG = {
  sepolia: {
    name: 'Sepolia Testnet',
    usdc: '0x1c7D4B196Cb0C6f48759ceD837DFC6D7d57AC20C',
    rpc: process.env.ETHEREUM_RPC_URL || 'https://rpc.sepolia.org',
  },
  mainnet: {
    name: 'Ethereum Mainnet',
    usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    rpc: process.env.ETHEREUM_RPC_URL || 'https://eth.llamarpc.com',
  },
};

const USDC_ABI = [
  'event Transfer(address indexed from, address indexed to, uint256 value)',
];

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'Method not allowed' });
  }

  const { txHash, orderId, signature } = request.body;

  if (!orderId || (!txHash && !signature)) {
    return response.status(400).json({ error: 'Missing txHash or orderId' });
  }

  let supabaseAdmin;
  try {
    supabaseAdmin = getSupabaseAdmin();
  } catch (err) {
    console.error('[verify-ethereum] configuracion incompleta:', err);
    return response.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
  }

  if (signature) {
    return verificarFirmaDePrueba({ orderId, signature, supabaseAdmin, response });
  }

  if (!COMPANY_WALLET || !ETHEREUM_RPC) {
    return response.status(500).json({
      error: 'Ethereum configuration missing',
      details: 'Set ETHEREUM_RPC_URL and COMPANY_ETHEREUM_WALLET in .env',
    });
  }

  const config = NETWORK_CONFIG[ETHEREUM_NETWORK] ?? NETWORK_CONFIG.sepolia;
  const usdc = USDC_ADDRESS || config.usdc;
  const rpc = ETHEREUM_RPC || config.rpc;

  try {
    const provider = new ethers.JsonRpcProvider(rpc);
    const receipt = await provider.getTransactionReceipt(txHash);

    // Recien enviada aun no esta en ningun bloque: eso no es un fallo, es que todavia
    // no hay nada que leer. El navegador reintenta en unos segundos.
    if (!receipt) {
      return response.status(202).json({
        pending: true,
        message: 'La transaccion aun no se ha confirmado en la red',
      });
    }

    if (receipt.status !== 1) {
      return response.status(400).json({
        error: 'TX_REVERTED',
        message: 'La red rechazo la transaccion. Suele ser saldo de USDC insuficiente.',
      });
    }

    if (receipt.to?.toLowerCase() !== usdc.toLowerCase()) {
      return response.status(400).json({
        error: 'WRONG_CONTRACT',
        message: 'La transaccion no va al contrato USDC configurado',
      });
    }

    // Decodificar el evento Transfer para verificar el monto y destinatario
    const iface = new ethers.Interface(USDC_ABI);
    let paymentValid = false;
    let amountReceived = 0n;

    for (const log of receipt.logs) {
      try {
        const event = iface.parseLog(log);
        if (
          event.name === 'Transfer' &&
          event.args.to.toLowerCase() === COMPANY_WALLET.toLowerCase()
        ) {
          paymentValid = true;
          amountReceived = event.args.value;
          break;
        }
      } catch (e) {
        // No es un evento Transfer, continuar
      }
    }

    if (!paymentValid) {
      return response.status(400).json({
        error: 'WRONG_RECIPIENT',
        message: 'La transferencia no llego a la wallet configurada',
      });
    }

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('total, status')
      .eq('id', orderId)
      .single();

    if (!order) {
      return response.status(404).json({ error: 'Order not found' });
    }

    if (order.status === 'paid') {
      return response.status(200).json({ ok: true, orderId, alreadyPaid: true });
    }

    // El total esta en COP y lo recibido en USDC: compararlos sin convertir daria
    // por bueno cualquier pago, porque 3.000.000 COP se leerian como 3.000.000 USDC.
    const expectedAmount = usdcToUnits(copToUsdc(order.total));

    if (amountReceived < expectedAmount) {
      return response.status(400).json({
        error: 'INSUFFICIENT_PAYMENT',
        message: `Se esperaban ${copToUsdc(order.total)} USDC y llegaron ${Number(amountReceived) / 10 ** USDC_DECIMALS}`,
      });
    }

    // payment_id lleva el hash: su indice unico impide saldar dos pedidos con la
    // misma transaccion, asi que un choque aqui es un intento de reuso, no un error.
    const { error: updateError } = await supabaseAdmin
      .from('orders')
      .update({
        status: 'paid',
        payment_id: txHash,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('status', 'pending');

    if (updateError) {
      if (updateError.code === '23505') {
        return response.status(409).json({
          error: 'TX_ALREADY_USED',
          message: 'Esa transaccion ya salda otro pedido',
        });
      }
      console.error('Error updating order:', updateError);
      return response.status(500).json({ error: 'Failed to update order' });
    }

    return response.status(200).json({
      ok: true,
      message: 'Payment verified successfully',
      orderId,
      amountReceived: Number(amountReceived) / Math.pow(10, USDC_DECIMALS),
    });
  } catch (error) {
    console.error('Error verifying payment:', error);
    return response.status(500).json({
      error: error.message || 'Failed to verify payment',
    });
  }
}

async function verificarFirmaDePrueba({ orderId, signature, supabaseAdmin, response }) {
  if (!enModoPrueba()) {
    return response.status(403).json({
      error: 'TEST_MODE_DISABLED',
      message: 'Este sitio no acepta pagos de prueba',
    });
  }

  // El mensaje se reconstruye aqui con el orderId recibido en vez de aceptar el que
  // mande el cliente: si no, una firma de un pedido serviria para saldar cualquier otro.
  let firmante;
  try {
    firmante = ethers.verifyMessage(mensajeDePrueba(orderId), signature);
  } catch (err) {
    return response.status(400).json({ error: 'BAD_SIGNATURE', message: 'Firma invalida' });
  }

  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('status')
    .eq('id', orderId)
    .single();

  if (!order) {
    return response.status(404).json({ error: 'Order not found' });
  }
  if (order.status === 'paid') {
    return response.status(200).json({ ok: true, orderId, alreadyPaid: true });
  }

  // El prefijo deja la prueba a la vista en el panel: una orden saldada asi no se
  // puede confundir con una venta cobrada de verdad.
  const { error: updateError } = await supabaseAdmin
    .from('orders')
    .update({
      status: 'paid',
      payment_id: `prueba:${firmante}:${orderId}`,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('status', 'pending');

  if (updateError) {
    console.error('[verify-ethereum] no se pudo marcar la prueba:', updateError);
    return response.status(500).json({ error: 'Failed to update order' });
  }

  return response.status(200).json({ ok: true, orderId, testMode: true, firmante });
}
