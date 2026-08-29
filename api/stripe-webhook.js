import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { buildWebhookEvent } from './_lib/stripe.js';
import { sendOrderPaidEmail, sendCustomerReceiptEmail } from './_lib/resend.js';
import { resolveSiteUrl } from './_lib/siteUrl.js';

// Sin esto Vercel entrega el cuerpo ya parseado y la firma nunca valida: hay que
// verificar exactamente los bytes que Stripe firmo.
export const config = { api: { bodyParser: false } };

async function leerCuerpoCrudo(req) {
  const partes = [];
  for await (const parte of req) partes.push(typeof parte === 'string' ? Buffer.from(parte) : parte);
  return Buffer.concat(partes);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    // El sitio cobra igual sin webhook: /api/confirm-checkout confirma al volver de
    // Stripe. Mientras no haya secreto, aqui no hay nada que verificar.
    console.warn('[stripe-webhook] STRIPE_WEBHOOK_SECRET sin configurar; evento ignorado');
    res.status(503).json({ error: 'WEBHOOK_NOT_CONFIGURED' });
    return;
  }

  let event;
  try {
    const raw = await leerCuerpoCrudo(req);
    event = buildWebhookEvent(raw, req.headers['stripe-signature']);
  } catch (err) {
    // Firma invalida: o no viene de Stripe, o el secreto no corresponde al entorno.
    console.error('[stripe-webhook] firma invalida:', err.message);
    res.status(400).json({ error: 'INVALID_SIGNATURE' });
    return;
  }

  const objeto = event.data?.object ?? {};
  const orderId = objeto.metadata?.orderId || objeto.client_reference_id;

  // Un evento que no reconocemos se acepta igual: devolver error haria que Stripe
  // reintentara para siempre algo que nunca vamos a procesar.
  const ESTADOS = {
    'checkout.session.completed': 'approved',
    'checkout.session.async_payment_succeeded': 'approved',
    'checkout.session.async_payment_failed': 'rejected',
    'checkout.session.expired': 'cancelled',
  };
  const estado = ESTADOS[event.type];
  if (!estado || !orderId) {
    res.status(200).json({ received: true, ignored: event.type });
    return;
  }

  // `completed` no siempre significa cobrado: con metodos asincronos la sesion se
  // completa y el dinero llega despues, en async_payment_succeeded.
  if (estado === 'approved' && objeto.payment_status !== 'paid') {
    res.status(200).json({ received: true, pending: true });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[stripe-webhook] configuracion incompleta:', err);
    res.status(503).json({ error: 'CONFIG_MISSING' });
    return;
  }

  const paymentId = typeof objeto.payment_intent === 'string'
    ? objeto.payment_intent
    : objeto.payment_intent?.id || objeto.id;

  const { data, error } = await supabase.rpc('confirm_order_payment', {
    p_order_id: orderId,
    p_payment_id: paymentId,
    p_status: estado,
  });

  if (error) {
    // 5xx para que Stripe reintente: el pago ocurrio y el pedido debe quedar al dia.
    console.error('[stripe-webhook] error al confirmar el pedido:', error);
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
    if (recibo.status === 'rejected') console.error('[stripe-webhook] recibo al cliente:', recibo.reason);
    if (aviso.status === 'rejected') console.error('[stripe-webhook] aviso al dueno:', aviso.reason);
  }

  res.status(200).json({ received: true, outcome: data?.outcome });
}
