import { clearCart } from './cart.js';
import { escapeHtml } from './escapeHtml.js';

export function renderOrderSummary(order) {
  if (!order) return '<p>No encontramos tu pedido.</p>';
  const itemsHtml = order.items.map((it) => `<li>${it.qty} x ${escapeHtml(it.name)}</li>`).join('');
  return `
    <h2>Pedido de ${escapeHtml(order.customer?.nombre ?? '')}</h2>
    <p>Estado del pedido: <b>${escapeHtml(order.status)}</b></p>
    <ul>${itemsHtml}</ul>
    <p>Total: $${order.total.toLocaleString('es-CO')} COP</p>
  `;
}

export async function mountOrderConfirmation(container, storage) {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  if (!id) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  // Al volver de Stripe se pregunta primero si el pago quedo hecho. Sin esto, un
  // pedido pagado se veria "pendiente" hasta que llegue el webhook, y si el webhook
  // no esta configurado, para siempre.
  try {
    await fetch('/api/confirm-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: id }),
    });
  } catch (err) {
    // El estado real se lee abajo igual; esto solo adelanta la confirmacion.
    console.error('[gracias] no se pudo confirmar el pago:', err);
  }

  const response = await fetch(`/api/order-status?id=${encodeURIComponent(id)}`);
  if (!response.ok) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  const order = await response.json();
  container.innerHTML = renderOrderSummary(order);

  // Solo vaciamos el carrito cuando el pedido quedo pagado. Si sigue pending o fue
  // rechazado, el cliente tiene que conservar su carrito para reintentar.
  if (storage && order?.status === 'paid') {
    clearCart(storage);
  }
}
