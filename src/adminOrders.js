import { db } from './firebase-client.js';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function renderOrderRow(order) {
  return `
    <tr data-id="${escapeHtml(order.id)}">
      <td>${escapeHtml(order.id)}</td>
      <td>${escapeHtml(order.customer?.nombre ?? '')}</td>
      <td>${escapeHtml(order.status)}</td>
      <td>$${order.total.toLocaleString('es-CO')}</td>
      <td><button type="button" class="ver-detalle" data-id="${escapeHtml(order.id)}">Ver detalle</button></td>
    </tr>
  `;
}

export function renderOrdersTable(orders) {
  if (!orders.length) return '<tr><td colspan="5">No hay pedidos todavia.</td></tr>';
  return orders.map(renderOrderRow).join('');
}

export function renderOrderDetail(order) {
  const itemsHtml = order.items
    .map((it) => `<li>${it.qty} x ${escapeHtml(it.name)} - $${it.price.toLocaleString('es-CO')}</li>`)
    .join('');
  return `
    <tr class="detalle-pedido" data-detalle-de="${escapeHtml(order.id)}">
      <td colspan="5">
        <p><b>Cliente:</b> ${escapeHtml(order.customer?.nombre ?? '')} - ${escapeHtml(order.customer?.telefono ?? '')} - ${escapeHtml(order.customer?.correo ?? '')}</p>
        <p><b>Envio:</b> ${escapeHtml(order.shipping?.direccion ?? '')}, ${escapeHtml(order.shipping?.ciudad ?? '')}, ${escapeHtml(order.shipping?.departamento ?? '')} (${escapeHtml(order.shipping?.codigoPostal ?? 'sin codigo postal')})</p>
        <ul>${itemsHtml}</ul>
      </td>
    </tr>
  `;
}

export function filterOrdersByStatus(orders, status) {
  if (status === 'todos') return orders;
  return orders.filter((o) => o.status === status);
}

export async function mountOrdersPage(container, filterSelect) {
  const { collection, getDocs, orderBy, query } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
  const snapshot = await getDocs(q);
  const allOrders = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));

  function repaint() {
    const filtered = filterOrdersByStatus(allOrders, filterSelect.value);
    container.innerHTML = renderOrdersTable(filtered);

    container.querySelectorAll('.ver-detalle').forEach((button) => {
      button.addEventListener('click', () => {
        const existing = container.querySelector(`[data-detalle-de="${button.dataset.id}"]`);
        if (existing) {
          existing.remove();
          return;
        }
        const order = allOrders.find((o) => o.id === button.dataset.id);
        button.closest('tr').insertAdjacentHTML('afterend', renderOrderDetail(order));
      });
    });
  }

  filterSelect.addEventListener('change', repaint);
  repaint();
}
