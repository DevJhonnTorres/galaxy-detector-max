import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { verifyBasePayment, isValidTxHash } from './_lib/basePay.js';
import { sendOrderPaidEmail } from './_lib/resend.js';

// Base Pay no tiene webhook: la transaccion la firma el navegador y este endpoint es
// quien la valida. Por eso nada de lo que llega en el cuerpo decide si el pedido queda
// pagado — solo el hash, que se contrasta contra la cadena.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const { orderId, txId } = req.body || {};

  if (!orderId || typeof orderId !== 'string') {
    res.status(400).json({ error: 'INVALID_ORDER_ID', message: 'Falta el identificador del pedido' });
    return;
  }
  if (!isValidTxHash(txId)) {
    res.status(400).json({ error: 'INVALID_TX', message: 'El identificador de la transaccion no es valido' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[confirm-base-payment] configuracion incompleta:', err);
    res.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
    return;
  }

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, status, payment_method, usdc_amount')
    .eq('id', orderId)
    .maybeSingle();

  if (orderError) {
    console.error('[confirm-base-payment] error al leer el pedido:', orderError);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }
  if (!order) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Pedido no encontrado' });
    return;
  }
  if (order.payment_method !== 'basepay') {
    res.status(400).json({ error: 'WRONG_METHOD', message: 'Este pedido no se paga con Base Pay' });
    return;
  }
  // Reintentar sobre un pedido ya pagado es normal: el navegador consulta en bucle
  // mientras la transaccion se confirma y puede llegar tarde con el mismo hash.
  if (order.status === 'paid') {
    res.status(200).json({ status: 'paid' });
    return;
  }
  if (!order.usdc_amount) {
    res.status(409).json({ error: 'NO_QUOTE', message: 'El pedido no tiene un monto en USDC cotizado' });
    return;
  }

  let payment;
  try {
    payment = await verifyBasePayment({
      txId,
      expectedAmount: Number(order.usdc_amount).toFixed(2),
    });
  } catch (err) {
    console.error('[confirm-base-payment] no se pudo verificar el pago:', err);
    res.status(502).json({ error: 'VERIFY_FAILED', message: 'No se pudo verificar el pago en la red Base' });
    return;
  }

  // Solo `completed` es dinero recibido. `pending` no se persiste: la transaccion sigue
  // viva y el navegador vuelve a preguntar.
  if (payment.status === 'pending') {
    res.status(200).json({ status: 'pending' });
    return;
  }
  if (payment.status !== 'completed') {
    console.warn('[confirm-base-payment] pago no completado:', payment.status, payment.message);
    res.status(200).json({ status: payment.status, message: payment.message });
    return;
  }

  const { data, error } = await supabase.rpc('confirm_order_payment', {
    p_order_id: orderId,
    p_payment_id: txId,
    p_status: 'approved',
  });

  if (error) {
    console.error('[confirm-base-payment] error al confirmar el pedido:', error);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  if (data?.outcome === 'paid') {
    // El pago ya ocurrio onchain: que falle el correo no puede deshacerlo ni
    // reportarse como pago fallido.
    try {
      await sendOrderPaidEmail({ orderId, ...data.order });
    } catch (err) {
      console.error('[confirm-base-payment] no se pudo enviar el correo:', err);
    }
  }

  res.status(200).json({ status: 'paid' });
}
