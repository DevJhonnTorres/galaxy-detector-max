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

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('orders')
    .select('id, status, items, total, customer')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    res.status(502).json({ error: 'DB_ERROR' });
    return;
  }
  if (!data) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  // Solo el nombre: el resto de los datos del cliente no son publicos.
  res.status(200).json({
    orderId: data.id,
    status: data.status,
    items: data.items,
    total: data.total,
    customer: { nombre: data.customer?.nombre },
  });
}
