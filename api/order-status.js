import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }

  const { id } = req.query || {};
  if (!id) {
    res.status(400).json({ error: 'MISSING_ID' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('[order-status] configuracion incompleta:', err);
    res.status(503).json({ error: 'CONFIG_MISSING', message: err.message });
    return;
  }

  const { data, error } = await supabase
    .from('orders')
    .select('id, status, items, total, customer, shipping, created_at, tracking_carrier, tracking_number, tracking_url, shipped_at')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    console.error('[order-status] error al leer el pedido:', error);
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }
  if (!data) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  // El recibo necesita los datos de envio y contacto del comprador, asi que esta
  // respuesta devuelve mas que antes. Quien tenga el uuid del pedido ve sus propios
  // datos: el id es un token de capacidad no adivinable (122 bits de azar) y no se
  // puede enumerar. Es el mismo modelo que un enlace de recibo por correo, pero
  // implica que el enlace es sensible y no debe compartirse.
  res.status(200).json({
    orderId: data.id,
    status: data.status,
    items: data.items,
    total: data.total,
    customer: data.customer,
    shipping: data.shipping,
    createdAt: data.created_at,
    tracking: data.tracking_number
      ? {
          carrier: data.tracking_carrier,
          number: data.tracking_number,
          url: data.tracking_url,
          shippedAt: data.shipped_at,
        }
      : null,
  });
}
