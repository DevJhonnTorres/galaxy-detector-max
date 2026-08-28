import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { getPayment } from './_lib/mercadopago.js';
import { sendOrderPaidEmail } from './_lib/resend.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  // El `notification_url` de la preferencia tambien recibe notificaciones de tipo
  // `merchant_order`. Ese id no es un id de pago: pasarlo a getPayment fallaria y
  // provocaria 502 + reintentos infinitos de Mercado Pago.
  const notificationType = req.body?.type || req.query?.topic;
  if (notificationType && notificationType !== 'payment') {
    res.status(200).json({ ignored: true, reason: 'not a payment notification' });
    return;
  }

  const paymentId = req.body?.data?.id || req.query?.['data.id'];
  if (!paymentId) {
    res.status(400).json({ error: 'MISSING_PAYMENT_ID' });
    return;
  }

  // Nunca se confia en el estado que trae el cuerpo del webhook: se consulta el pago real.
  let payment;
  try {
    payment = await getPayment(paymentId);
  } catch (err) {
    res.status(502).json({ error: 'MP_LOOKUP_FAILED' });
    return;
  }

  const orderId = payment.external_reference;
  if (!orderId) {
    res.status(200).json({ ignored: true });
    return;
  }

  // Toda la confirmacion (idempotencia, descuento de stock con guarda de sobreventa y
  // cambio de estado) ocurre dentro de una unica transaccion de Postgres.
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc('confirm_order_payment', {
    p_order_id: orderId,
    p_payment_id: String(paymentId),
    p_status: payment.status,
  });

  if (error) {
    // Incluye el caso de stock insuficiente: la RPC lanza y revierte todo. Un 502
    // hace que Mercado Pago reintente, que es el comportamiento deseado.
    console.error(`[mp-webhook] fallo confirm_order_payment del pedido ${orderId}:`, error);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  if (data?.outcome === 'paid') {
    try {
      await sendOrderPaidEmail({ orderId, ...data.order });
    } catch (err) {
      // El pago SI se confirmo. Si respondieramos error, Mercado Pago reintentaria y la
      // RPC devolveria `already_paid`, asi que el correo se perderia igual.
      console.error(`[mp-webhook] fallo el envio del correo del pedido ${orderId}:`, err);
    }
  }

  res.status(200).json({ received: true });
}
