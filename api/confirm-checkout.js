import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { retrieveCheckoutSession } from './_lib/stripe.js';
import { sendOrderPaidEmail, sendCustomerReceiptEmail } from './_lib/resend.js';
import { resolveSiteUrl } from './_lib/siteUrl.js';

// Respaldo del webhook: cuando el cliente vuelve de Stripe, esta ruta le pregunta a
// Stripe si la sesion quedo pagada y confirma el pedido.
//
// No sustituye al webhook —si el cliente cierra la pestaña tras pagar, nadie llama
// aqui— pero permite vender desde el primer dia con solo la clave secreta, y cubre
// el caso de un webhook caido o mal configurado.
//
// Es seguro exponerla sin autenticacion: el estado del pago lo dicta Stripe, no quien
// llama; el id del pedido es un uuid no adivinable; y confirm_order_payment es
// idempotente, asi que coincidir con el webhook no descuenta stock dos veces.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const { orderId } = req.body || {};
  if (!orderId || typeof orderId !== 'string') {
    res.status(400).json({ error: 'INVALID_ORDER_ID' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[confirm-checkout] configuracion incompleta:', err);
    res.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
    return;
  }

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, status, checkout_session_id')
    .eq('id', orderId)
    .maybeSingle();

  if (orderError) {
    console.error('[confirm-checkout] error al leer el pedido:', orderError);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }
  if (!order) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }
  // El webhook pudo haber llegado primero: no hay nada que hacer.
  if (order.status === 'paid') {
    res.status(200).json({ status: 'paid' });
    return;
  }
  if (!order.checkout_session_id) {
    res.status(200).json({ status: order.status });
    return;
  }

  let session;
  try {
    session = await retrieveCheckoutSession(order.checkout_session_id);
  } catch (err) {
    console.error('[confirm-checkout] no se pudo consultar la sesion:', err);
    res.status(502).json({ error: 'STRIPE_ERROR' });
    return;
  }

  if (session.payment_status !== 'paid') {
    res.status(200).json({ status: order.status, paymentStatus: session.payment_status });
    return;
  }

  const paymentId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent?.id || session.id;

  const { data, error } = await supabase.rpc('confirm_order_payment', {
    p_order_id: orderId,
    p_payment_id: paymentId,
    p_status: 'approved',
  });

  if (error) {
    // Puede ser la carrera con el webhook chocando contra el indice unico de
    // payment_id. El pago esta bien; el pedido ya quedo (o quedara) pagado.
    console.error('[confirm-checkout] error al confirmar el pedido:', error);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  if (data?.outcome === 'paid') {
    // El cobro ya ocurrio: que falle un correo no puede deshacerlo ni reportarse como
    // pago fallido. allSettled para que fallar uno no impida el envio del otro.
    const pedido = { orderId, ...data.order };
    const siteUrl = resolveSiteUrl(req);

    const [recibo, aviso] = await Promise.allSettled([
      sendCustomerReceiptEmail(pedido, siteUrl),
      sendOrderPaidEmail(pedido),
    ]);
    if (recibo.status === 'rejected') console.error('[confirm-checkout] recibo al cliente:', recibo.reason);
    if (aviso.status === 'rejected') console.error('[confirm-checkout] aviso al dueno:', aviso.reason);
  }

  res.status(200).json({ status: 'paid' });
}
