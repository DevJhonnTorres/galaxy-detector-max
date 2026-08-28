import { buildOrderFromCart } from './_lib/orderPricing.js';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { createPreference } from './_lib/mercadopago.js';
import { copToUsdc } from './_lib/currency.js';
import { getBasePayConfig } from './_lib/basePay.js';

const PAYMENT_METHODS = ['mercadopago', 'basepay'];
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

  const { items, customer, shipping, paymentMethod = 'mercadopago' } = req.body || {};

  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    res.status(400).json({ error: 'INVALID_PAYMENT_METHOD', message: 'Metodo de pago no soportado' });
    return;
  }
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

  // Sin este try, una variable de entorno ausente tumba la funcion entera y Vercel
  // responde un 500 opaco: el cliente ve "intenta de nuevo" y no hay pista de la causa.
  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[create-order] configuracion incompleta:', err);
    res.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
    return;
  }

  // Los precios SIEMPRE salen de la base, nunca del cuerpo de la peticion.
  const productIds = [...new Set(items.map((item) => item.productId))];
  const { data: productRows, error: productsError } = await supabase
    .from('products')
    .select('*')
    .in('id', productIds);

  if (productsError) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  const productsById = {};
  for (const row of productRows ?? []) productsById[row.id] = row;

  const priced = buildOrderFromCart(items, productsById);
  if (!priced.ok) {
    res.status(400).json({ error: priced.error, message: priced.message });
    return;
  }

  // La cotizacion en USDC se calcula aqui, con la tasa del servidor, y se guarda con el
  // pedido: es el unico monto contra el que se validara el pago mas adelante.
  let usdcAmount = null;
  let basePayRecipient = null;
  let basePayTestnet = null;
  if (paymentMethod === 'basepay') {
    try {
      const config = getBasePayConfig();
      basePayRecipient = config.recipient;
      basePayTestnet = config.testnet;
      usdcAmount = copToUsdc(priced.total);
    } catch (err) {
      console.error('[create-order] Base Pay mal configurado:', err);
      res.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
      return;
    }
  }

  const { data: order, error: insertError } = await supabase
    .from('orders')
    .insert({
      items: priced.items,
      customer: pickFields(customer, CUSTOMER_FIELDS),
      shipping: pickFields(shipping, SHIPPING_FIELDS),
      total: priced.total,
      status: 'pending',
      payment_method: paymentMethod,
      usdc_amount: usdcAmount,
    })
    .select()
    .single();

  if (insertError || !order) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }

  // Base Pay no redirige a ninguna pasarela: el navegador firma la transferencia de
  // USDC con estos datos y despues llama a /api/confirm-base-payment.
  if (paymentMethod === 'basepay') {
    res.status(200).json({
      orderId: order.id,
      usdcAmount,
      recipient: basePayRecipient,
      testnet: basePayTestnet,
    });
    return;
  }

  const siteUrl = process.env.SITE_URL || 'http://localhost:3000';

  let preference;
  try {
    preference = await createPreference({
      orderId: order.id,
      items: priced.items,
      backUrls: {
        success: `${siteUrl}/tienda/gracias.html?id=${order.id}`,
        failure: `${siteUrl}/tienda/pago-fallido.html?id=${order.id}`,
        pending: `${siteUrl}/tienda/gracias.html?id=${order.id}`,
      },
      notificationUrl: `${siteUrl}/api/mp-webhook`,
    });
  } catch (err) {
    // Best effort: si tampoco se puede marcar como fallido, igual hay que
    // responder al cliente en vez de dejar la peticion colgada.
    try {
      await supabase
        .from('orders')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', order.id);
    } catch (updateErr) {
      // ignorado a proposito
    }
    res.status(502).json({ error: 'MP_PREFERENCE_FAILED' });
    return;
  }

  await supabase
    .from('orders')
    .update({ mp_preference_id: preference.id, updated_at: new Date().toISOString() })
    .eq('id', order.id);

  res.status(200).json({ orderId: order.id, initPoint: preference.initPoint });
}
