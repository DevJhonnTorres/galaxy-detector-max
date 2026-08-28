import { getFirestoreDb, FieldValue } from './_lib/firebaseAdmin.js';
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

  const db = getFirestoreDb();
  const orderRef = db.collection('orders').doc(orderId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return null;
    const data = snap.data();

    // Solo `paid` es terminal. Un pago rechazado puede reintentarse contra la misma
    // preferencia y llegar despues como aprobado: si cortaramos en `rejected`, ese
    // pedido nunca se marcaria como pagado.
    if (data.status === 'paid') return null;

    if (payment.status === 'approved') {
      // Firestore prohibe leer despues de escribir dentro de una misma transaccion:
      // TODAS las lecturas de productos van antes de cualquier update.
      const items = data.items ?? [];
      const productRefs = items.map((item) => db.collection('products').doc(item.productId));
      const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));

      let stockShortfall = false;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const productSnap = productSnaps[i];
        if (!productSnap.exists) continue;
        const currentStock = productSnap.data().stock ?? 0;
        const nextStock = currentStock - item.qty;
        // El stock se valida al crear el pedido y se descuenta al confirmarlo, asi que
        // dos compradores simultaneos de la ultima unidad pueden pagar ambos. No
        // reservamos stock (fuera de alcance), pero dejamos la senal en el pedido.
        if (nextStock < 0) stockShortfall = true;
        tx.update(productRefs[i], { stock: Math.max(0, nextStock) });
      }

      const orderUpdate = {
        status: 'paid',
        mpPaymentId: String(paymentId),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (stockShortfall) orderUpdate.stockShortfall = true;
      tx.update(orderRef, orderUpdate);

      return { shouldEmail: true, orderSnapshot: data };
    }

    if (payment.status === 'rejected' || payment.status === 'cancelled') {
      tx.update(orderRef, {
        status: payment.status,
        mpPaymentId: String(paymentId),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return null;
  });

  if (result?.shouldEmail) {
    try {
      await sendOrderPaidEmail({ orderId, ...result.orderSnapshot });
    } catch (err) {
      // El pago SI se proceso (la transaccion ya confirmo `paid`). Si respondieramos
      // error, Mercado Pago reintentaria y la guardia de idempotencia saltaria el
      // pedido, asi que el correo se perderia igual. Registramos y confirmamos.
      console.error(`[mp-webhook] fallo el envio del correo del pedido ${orderId}:`, err);
    }
  }

  res.status(200).json({ received: true });
}
