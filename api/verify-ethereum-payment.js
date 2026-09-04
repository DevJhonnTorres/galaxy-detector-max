import { ethers } from 'ethers';
import { supabaseAdmin } from './_lib/supabaseAdmin.js';

const ETHEREUM_RPC = process.env.ETHEREUM_RPC_URL || 'https://eth.llamarpc.com';
const COMPANY_WALLET = process.env.COMPANY_ETHEREUM_WALLET;
const USDC_ADDRESS = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDC_DECIMALS = 6;

const USDC_ABI = [
  'event Transfer(address indexed from, address indexed to, uint256 value)',
];

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'Method not allowed' });
  }

  if (!COMPANY_WALLET) {
    return response.status(500).json({ error: 'Company wallet not configured' });
  }

  const { txHash, orderId } = request.body;

  if (!txHash || !orderId) {
    return response.status(400).json({ error: 'Missing txHash or orderId' });
  }

  try {
    const provider = new ethers.JsonRpcProvider(ETHEREUM_RPC);
    const receipt = await provider.getTransactionReceipt(txHash);

    if (!receipt) {
      return response.status(400).json({ error: 'Transaction not found' });
    }

    if (receipt.status !== 1) {
      return response.status(400).json({ error: 'Transaction failed' });
    }

    // Verificar que la transacción va al contrato USDC
    if (receipt.to?.toLowerCase() !== USDC_ADDRESS.toLowerCase()) {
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
