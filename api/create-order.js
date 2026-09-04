import { buildOrderFromCart } from './_lib/orderPricing.js';
import { getSupabaseAdmin, describeServiceRoleKey } from './_lib/supabaseAdmin.js';
import { createCheckoutSession } from './_lib/stripe.js';
import { resolveSiteUrl } from './_lib/siteUrl.js';
import { enModoPrueba } from './_lib/ethereumTestMode.js';
import { importeACobrar } from './_lib/precioCripto.js';
import { esMonedaValida } from '../src/monedasCripto.js';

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

  const { items, customer, shipping, paymentMethod, currency } = req.body || {};
  const esCripto = paymentMethod === 'ethereum';

  if (esCripto && !esMonedaValida(currency)) {
    res.status(400).json({ error: 'INVALID_CURRENCY', message: `Moneda no soportada: ${currency}` });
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
    console.error('[create-order] no se pudieron leer los productos:', productsError);
    res.status(502).json({
      error: 'DB_ERROR',
      message: `Al leer productos: ${productsError.message}`,
      claveCargada: describeServiceRoleKey(),
    });
    return;
  }

  const productsById = {};
  for (const row of productRows ?? []) productsById[row.id] = row;

  const priced = buildOrderFromCart(items, productsById);
  if (!priced.ok) {
    res.status(400).json({ error: priced.error, message: priced.message });
    return;
  }

  const { data: order, error: insertError } = await supabase
    .from('orders')
    .insert({
      items: priced.items,
      customer: pickFields(customer, CUSTOMER_FIELDS),
      shipping: pickFields(shipping, SHIPPING_FIELDS),
      total: priced.total,
      status: 'pending',
      payment_method: esCripto ? 'ethereum' : 'stripe',
    })
    .select()
    .single();

  if (insertError || !order) {
    // Se devuelve la causa real: un fallo de permisos, uno de esquema y uno de red se
    // ven identicos con un mensaje generico, y los logs de Vercel no siempre estan a mano.
    console.error('[create-order] no se pudo guardar el pedido:', insertError);
    res.status(502).json({ error: 'DB_ERROR', message: `Al guardar el pedido: ${insertError?.message ?? 'sin fila devuelta'}` });
    return;
  }

  // El pago cripto se firma en la wallet del cliente: abrir una sesion de Stripe aqui
  // marcaria la orden como fallida cuando la pasarela no responde, sin razon.
  if (esCripto) {
    // El importe lo fija el servidor y queda grabado en la orden. Si lo calculara el
    // navegador, bastaria con declarar un precio inventado de ETH para pagar centavos:
    // la verificacion compara contra este numero, no contra lo que diga el cliente.
    const { cantidad, moneda, error: precioError } = await importeACobrar(priced.total, currency, { supabase });

    if (precioError) {
      await supabase
        .from('orders')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', order.id);
      res.status(503).json({ error: 'PRICE_UNAVAILABLE', message: precioError });
      return;
    }

    await supabase
      .from('orders')
      .update({
        crypto_currency: currency,
        crypto_amount: String(cantidad),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    res.status(200).json({
      orderId: order.id,
      testMode: enModoPrueba(),
      currency,
      amount: cantidad,
      decimals: moneda.decimales,
    });
    return;
  }

  const siteUrl = resolveSiteUrl(req);

  let session;
  try {
    session = await createCheckoutSession({
      orderId: order.id,
      items: priced.items,
      customerEmail: customer.correo,
      successUrl: `${siteUrl}/tienda/gracias.html?id=${order.id}`,
      cancelUrl: `${siteUrl}/tienda/pago-fallido.html?id=${order.id}`,
    });
  } catch (err) {
    console.error('[create-order] Stripe rechazo la sesion:', err);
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
    res.status(502).json({ error: 'STRIPE_SESSION_FAILED', message: 'No pudimos abrir la pasarela de pago' });
    return;
  }

  await supabase
    .from('orders')
    .update({ checkout_session_id: session.id, updated_at: new Date().toISOString() })
    .eq('id', order.id);

  res.status(200).json({ orderId: order.id, checkoutUrl: session.url });
}
