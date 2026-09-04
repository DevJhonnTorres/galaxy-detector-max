import { ethers } from 'ethers';
import { supabaseAdmin } from './_lib/supabaseAdmin.js';

// Configuración por red
const ETHEREUM_NETWORK = process.env.ETHEREUM_NETWORK || 'sepolia';
const ETHEREUM_RPC = process.env.ETHEREUM_RPC_URL;
const COMPANY_WALLET = process.env.COMPANY_ETHEREUM_WALLET;
const USDC_ADDRESS = process.env.USDC_ADDRESS;
const USDC_DECIMALS = 6;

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

  if (!COMPANY_WALLET || !ETHEREUM_RPC) {
    return response.status(500).json({
      error: 'Ethereum configuration missing',
      details: 'Set ETHEREUM_RPC_URL and COMPANY_ETHEREUM_WALLET in .env',
    });
  }

  const { txHash, orderId } = request.body;

  if (!txHash || !orderId) {
    return response.status(400).json({ error: 'Missing txHash or orderId' });
  }

  const config = NETWORK_CONFIG[ETHEREUM_NETWORK];
  const usdc = USDC_ADDRESS || config.usdc;
  const rpc = ETHEREUM_RPC || config.rpc;

  try {
    const provider = new ethers.JsonRpcProvider(rpc);
    const receipt = await provider.getTransactionReceipt(txHash);

    if (!receipt) {
      return response.status(400).json({ error: 'Transaction not found' });
    }

    if (receipt.status !== 1) {
      return response.status(400).json({ error: 'Transaction failed' });
    }

    // Verificar que la transacción va al contrato USDC
    if (receipt.to?.toLowerCase() !== usdc.toLowerCase()) {
      return response.status(400).json({ error: 'Invalid transaction target' });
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
      return response.status(400).json({ error: 'Payment not received to company wallet' });
    }

    // Obtener la orden para verificar el monto
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('total')
      .eq('id', orderId)
      .single();

    if (!order) {
      return response.status(404).json({ error: 'Order not found' });
    }

    // Convertir el monto de la orden a USDC (6 decimales)
    const expectedAmount = BigInt(order.total * Math.pow(10, USDC_DECIMALS));

    if (amountReceived < expectedAmount) {
      return response.status(400).json({
        error: `Insufficient payment. Expected ${order.total} USDC, got ${Number(amountReceived) / Math.pow(10, USDC_DECIMALS)} USDC`,
      });
    }

    // Actualizar el estado de la orden a pagada
    const { error: updateError } = await supabaseAdmin
      .from('orders')
      .update({
        payment_status: 'paid',
        payment_method: 'ethereum',
        transaction_hash: txHash,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);

    if (updateError) {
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
