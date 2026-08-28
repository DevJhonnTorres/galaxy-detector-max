import { getFirestoreDb } from './_lib/firebaseAdmin.js';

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

  const db = getFirestoreDb();
  const snap = await db.collection('orders').doc(id).get();
  if (!snap.exists) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  const data = snap.data();
  res.status(200).json({
    orderId: id,
    status: data.status,
    items: data.items,
    total: data.total,
    customer: { nombre: data.customer?.nombre },
  });
}
