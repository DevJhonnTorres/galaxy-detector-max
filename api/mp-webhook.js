import { getFirestoreDb, FieldValue } from './_lib/firebaseAdmin.js';
import { getPayment } from './_lib/mercadopago.js';
import { sendOrderPaidEmail } from './_lib/resend.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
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

  let shouldEmail = false;
  let orderSnapshot = null;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return;
    const data = snap.data();
    if (data.status === 'paid' || data.status === 'rejected') return;

    if (payment.status === 'approved') {
      for (const item of data.items) {
        const productRef = db.collection('products').doc(item.productId);
        const productSnap = await tx.get(productRef);
        if (productSnap.exists) {
          const currentStock = productSnap.data().stock ?? 0;
          tx.update(productRef, { stock: Math.max(0, currentStock - item.qty) });
        }
      }
      tx.update(orderRef, { status: 'paid', mpPaymentId: String(paymentId), updatedAt: FieldValue.serverTimestamp() });
      shouldEmail = true;
      orderSnapshot = data;
    } else if (payment.status === 'rejected' || payment.status === 'cancelled') {
      tx.update(orderRef, { status: payment.status, mpPaymentId: String(paymentId), updatedAt: FieldValue.serverTimestamp() });
    }
  });

  if (shouldEmail && orderSnapshot) {
    await sendOrderPaidEmail({ orderId, ...orderSnapshot });
  }

  res.status(200).json({ received: true });
}
