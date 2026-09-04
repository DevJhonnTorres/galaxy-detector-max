import { ethers } from 'ethers';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { enModoPrueba, mensajeDePrueba } from './_lib/ethereumTestMode.js';
import { MONEDAS, aUnidadesMinimas, desdeUnidadesMinimas } from '../src/monedasCripto.js';

const ETHEREUM_RPC = process.env.ETHEREUM_RPC_URL || 'https://mainnet.base.org';
const COMPANY_WALLET = process.env.COMPANY_ETHEREUM_WALLET;

const ERC20_ABI = [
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

  if (!COMPANY_WALLET) {
    return response.status(500).json({
      error: 'Ethereum configuration missing',
      details: 'Set COMPANY_ETHEREUM_WALLET in .env',
    });
  }

  try {
    // La orden manda: moneda e importe se fijaron al crearla, asi que lo que diga el
    // navegador aqui es irrelevante para decidir si el pago alcanza.
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('total, status, crypto_currency, crypto_amount')
      .eq('id', orderId)
      .single();

    if (!order) {
      return response.status(404).json({ error: 'Order not found' });
    }
    if (order.status === 'paid') {
      return response.status(200).json({ ok: true, orderId, alreadyPaid: true });
    }

    const moneda = MONEDAS[order.crypto_currency];
    if (!moneda || !order.crypto_amount) {
      return response.status(400).json({
        error: 'ORDER_WITHOUT_PRICE',
        message: 'La orden no tiene importe en cripto grabado',
      });
    }

    const provider = new ethers.JsonRpcProvider(ETHEREUM_RPC);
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
        message: `La red rechazo la transaccion. Suele ser saldo de ${moneda.simbolo} insuficiente.`,
      });
    }

    const esperado = aUnidadesMinimas(order.crypto_amount, moneda.decimales);
    const { recibido, error: lecturaError } = moneda.nativa
      ? await leerPagoNativo(provider, txHash)
      : leerPagoToken(receipt, moneda);

    if (lecturaError) {
      return response.status(400).json({ error: 'WRONG_RECIPIENT', message: lecturaError });
    }

    if (recibido < esperado) {
      return response.status(400).json({
        error: 'INSUFFICIENT_PAYMENT',
        message: `Se esperaban ${order.crypto_amount} ${moneda.simbolo} y llegaron ${desdeUnidadesMinimas(recibido, moneda.decimales)}`,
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
      orderId,
      currency: moneda.simbolo,
      amountReceived: desdeUnidadesMinimas(recibido, moneda.decimales),
    });
  } catch (error) {
    console.error('Error verifying payment:', error);
    return response.status(500).json({
      error: error.message || 'Failed to verify payment',
    });
  }
}

// ETH nativo no emite ningun evento: el importe viaja en el campo `value` de la
// transaccion, asi que hay que leer la transaccion misma y no los logs del recibo.
async function leerPagoNativo(provider, txHash) {
  const tx = await provider.getTransaction(txHash);
  if (!tx) {
    return { recibido: 0n, error: 'No se pudo leer la transaccion' };
  }
  if (tx.to?.toLowerCase() !== COMPANY_WALLET.toLowerCase()) {
    return { recibido: 0n, error: 'El ETH no llego a la wallet configurada' };
  }
  return { recibido: tx.value };
}

// Un token si emite Transfer, y ahi van destinatario e importe. Se exige ademas que
// el log venga del contrato de esa moneda: cualquiera puede emitir un Transfer con
// el mismo formato desde un contrato propio y hacerlo pasar por un pago.
function leerPagoToken(receipt, moneda) {
  const iface = new ethers.Interface(ERC20_ABI);

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== moneda.contrato.toLowerCase()) continue;
    try {
      const evento = iface.parseLog(log);
      if (
        evento.name === 'Transfer' &&
        evento.args.to.toLowerCase() === COMPANY_WALLET.toLowerCase()
      ) {
        return { recibido: evento.args.value };
      }
    } catch {
      // El log no es un Transfer: se ignora y se sigue con el siguiente.
    }
  }

  return { recibido: 0n, error: `La transferencia de ${moneda.simbolo} no llego a la wallet configurada` };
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
