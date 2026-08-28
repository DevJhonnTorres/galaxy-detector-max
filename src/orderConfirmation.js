export function renderOrderSummary(order) {
  if (!order) return '<p>No encontramos tu pedido.</p>';
  const itemsHtml = order.items.map((it) => `<li>${it.qty} x ${it.name}</li>`).join('');
  return `
    <h2>Gracias por tu compra, ${order.customer?.nombre ?? ''}</h2>
    <p>Estado del pedido: <b>${order.status}</b></p>
    <ul>${itemsHtml}</ul>
    <p>Total: $${order.total.toLocaleString('es-CO')} COP</p>
  `;
}

export async function mountOrderConfirmation(container) {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  if (!id) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  const response = await fetch(`/api/order-status?id=${encodeURIComponent(id)}`);
  if (!response.ok) {
    container.innerHTML = renderOrderSummary(null);
    return;
  }
  const order = await response.json();
  container.innerHTML = renderOrderSummary(order);
}
