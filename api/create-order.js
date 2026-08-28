import { buildOrderFromCart } from './_lib/orderPricing.js';
import { getFirestoreDb } from './_lib/firebaseAdmin.js';
import { createPreference } from './_lib/mercadopago.js';

const MAX_FIELD_LENGTH = 200;
const CUSTOMER_FIELDS = ['nombre', 'telefono', 'correo'];
const SHIPPING_FIELDS = ['direccion', 'ciudad', 'departamento', 'codigoPostal', 'pais'];

// El cuerpo de la peticion es publico: nunca se guarda tal cual. Solo se copian los
// campos conocidos y se recorta su longitud (truncar, no rechazar el pedido entero).
function pickFields(source, fields) {
  const picked = {};
  for (const field of fields) {
    const value = source?.[field];
    picked[field] = value === undefined || value === null ? '' : String(value).slice(0, MAX_FIELD_LENGTH);
  }
  return picked;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const { items, customer, shipping } = req.body || {};

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'EMPTY_CART', message: 'El carrito esta vacio' });
    return;
  }
  if (!customer?.nombre || !customer?.telefono || !customer?.correo) {
    res.status(400).json({ error: 'INVALID_CUSTOMER', message: 'Faltan datos del cliente' });
    return;
  }
  if (!shipping?.direccion || !shipping?.ciudad || !shipping?.departamento) {
    res.status(400).json({ error: 'INVALID_SHIPPING', message: 'Faltan datos de envio' });
    return;
  }

  let priced;
  let orderRef;

  try {
    const db = getFirestoreDb();

    const productsById = {};
    for (const item of items) {
      const snap = await db.collection('products').doc(item.productId).get();
      if (snap.exists) productsById[item.productId] = snap.data();
    }

    priced = buildOrderFromCart(items, productsById);
    if (!priced.ok) {
      res.status(400).json({ error: priced.error, message: priced.message });
      return;
    }

    const now = new Date();
    orderRef = await db.collection('orders').add({
      items: priced.items,
      customer: pickFields(customer, CUSTOMER_FIELDS),
      shipping: pickFields(shipping, SHIPPING_FIELDS),
      total: priced.total,
      status: 'pending',
      mpPreferenceId: null,
      mpPaymentId: null,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    res.status(502).json({ error: 'FIRESTORE_ERROR' });
    return;
  }

  const siteUrl = process.env.SITE_URL || 'http://localhost:3000';

  let preference;
  try {
    preference = await createPreference({
      orderId: orderRef.id,
      items: priced.items,
      backUrls: {
        success: `${siteUrl}/tienda/gracias.html?id=${orderRef.id}`,
        failure: `${siteUrl}/tienda/pago-fallido.html?id=${orderRef.id}`,
        pending: `${siteUrl}/tienda/gracias.html?id=${orderRef.id}`,
      },
      notificationUrl: `${siteUrl}/api/mp-webhook`,
    });
  } catch (err) {
    try {
      await orderRef.update({ status: 'failed', updatedAt: new Date() });
    } catch (updateErr) {
      // best effort: marking the order as failed also failed, but we still
      // must respond to the client rather than leaving the request hanging.
    }
    res.status(502).json({ error: 'MP_PREFERENCE_FAILED' });
    return;
  }

  await orderRef.update({ mpPreferenceId: preference.id, updatedAt: new Date() });
  res.status(200).json({ orderId: orderRef.id, initPoint: preference.initPoint });
}
