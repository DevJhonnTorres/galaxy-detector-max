import { supabase } from './supabase-client.js';
import { escapeHtml } from './escapeHtml.js';
import { mountMetrics } from './adminMetrics.js';

const ESTADOS = {
  paid: 'Pagado', pending: 'Pendiente', rejected: 'Rechazado',
  cancelled: 'Cancelado', failed: 'Fallido',
};

export function formatCop(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

export function shortRef(orderId) {
  return String(orderId || '').replace(/-/g, '').slice(-8).toUpperCase();
}

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

// El envio es el estado que el dueño mira cada dia: un pedido pagado sin guia es
// trabajo pendiente, y merece verse de un vistazo.
export function shippingLabel(order) {
  if (order.status !== 'paid') return { texto: '—', clase: '' };
  if (order.tracking_number) return { texto: 'Enviado', clase: 'ok' };
  return { texto: 'Por despachar', clase: 'wait' };
}

export function renderOrderRow(order) {
  const envio = shippingLabel(order);
  return `
    <tr data-id="${escapeHtml(order.id)}">
      <td class="mono">#${escapeHtml(shortRef(order.id))}</td>
      <td>${escapeHtml(formatDate(order.created_at))}</td>
      <td>${escapeHtml(order.customer?.nombre ?? '')}</td>
      <td><span class="pill ${escapeHtml(order.status)}">${escapeHtml(ESTADOS[order.status] ?? order.status)}</span></td>
      <td><span class="pill ${escapeHtml(envio.clase)}">${escapeHtml(envio.texto)}</span></td>
      <td class="num">${formatCop(order.total)}</td>
      <td><button type="button" class="ver-detalle" data-id="${escapeHtml(order.id)}">Ver detalle</button></td>
    </tr>
  `;
}

export function renderOrdersTable(orders) {
  if (!orders.length) return '<tr><td colspan="7">No hay pedidos todavia.</td></tr>';
  return orders.map(renderOrderRow).join('');
}

export function renderOrderDetail(order) {
  const itemsHtml = (order.items || [])
    .map((it) => `<li>${it.qty} x ${escapeHtml(it.name)} — ${formatCop(it.price)}</li>`)
    .join('');

  const s = order.shipping || {};
  const c = order.customer || {};

  return `
    <tr class="detalle-pedido" data-detalle-de="${escapeHtml(order.id)}">
      <td colspan="7">
        <div class="detalle-grid">
          <div>
            <h4>Cliente</h4>
            <p>${escapeHtml(c.nombre ?? '')}<br>${escapeHtml(c.telefono ?? '')}<br>${escapeHtml(c.correo ?? '')}</p>
            <h4>Envio</h4>
            <p>${escapeHtml(s.direccion ?? '')}<br>${escapeHtml(s.ciudad ?? '')}, ${escapeHtml(s.departamento ?? '')}<br>${escapeHtml(s.codigoPostal || 'sin codigo postal')}</p>
            <h4>Articulos</h4>
            <ul>${itemsHtml}</ul>
          </div>
          <div>
            <h4>Guia de envio</h4>
            <form class="guia-form" data-id="${escapeHtml(order.id)}">
              <label>Transportadora</label>
              <input type="text" name="carrier" value="${escapeHtml(order.tracking_carrier ?? '')}" placeholder="Servientrega, Interrapidisimo...">
              <label>Numero de guia</label>
              <input type="text" name="number" value="${escapeHtml(order.tracking_number ?? '')}" placeholder="123456789">
              <label>Enlace de seguimiento (opcional)</label>
              <input type="url" name="url" value="${escapeHtml(order.tracking_url ?? '')}" placeholder="https://...">
              <button type="submit" class="btn btn-gold">Guardar guia</button>
              <p class="guia-msg"></p>
            </form>
            ${order.shipped_at ? `<p class="guia-fecha">Despachado el ${escapeHtml(formatDate(order.shipped_at))}</p>` : ''}
          </div>
        </div>
      </td>
    </tr>
  `;
}

export function filterOrdersByStatus(orders, status) {
  if (status === 'todos') return orders;
  if (status === 'por-despachar') return orders.filter((o) => o.status === 'paid' && !o.tracking_number);
  return orders.filter((o) => o.status === status);
}

export function searchOrders(orders, termino) {
  const q = String(termino || '').trim().toLowerCase();
  if (!q) return orders;
  return orders.filter((o) =>
    shortRef(o.id).toLowerCase().includes(q)
    || (o.customer?.nombre ?? '').toLowerCase().includes(q)
    || (o.customer?.correo ?? '').toLowerCase().includes(q)
    || (o.tracking_number ?? '').toLowerCase().includes(q));
}

export async function mountOrdersPage(container, filterSelect, opciones = {}) {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    container.innerHTML = `<tr><td colspan="7">Error al cargar pedidos: ${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  const allOrders = data ?? [];

  if (opciones.statsEl) {
    mountMetrics(allOrders, opciones);
  }

  function repaint() {
    const filtrados = searchOrders(
      filterOrdersByStatus(allOrders, filterSelect.value),
      opciones.searchInput?.value,
    );
    container.innerHTML = renderOrdersTable(filtrados);

    container.querySelectorAll('.ver-detalle').forEach((button) => {
      button.addEventListener('click', () => {
        const abierto = container.querySelector(`[data-detalle-de="${button.dataset.id}"]`);
        if (abierto) {
          abierto.remove();
          return;
        }
        const order = allOrders.find((o) => o.id === button.dataset.id);
        button.closest('tr').insertAdjacentHTML('afterend', renderOrderDetail(order));
        wireGuiaForm(container, allOrders, button.dataset.id, repaint);
      });
    });
  }

  filterSelect.addEventListener('change', repaint);
  opciones.searchInput?.addEventListener('input', repaint);
  repaint();
}

function wireGuiaForm(container, allOrders, orderId, repaint) {
  const form = container.querySelector(`.guia-form[data-id="${orderId}"]`);
  if (!form) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const msg = form.querySelector('.guia-msg');
    const datos = Object.fromEntries(new FormData(form).entries());
    const numero = datos.number?.trim();

    const boton = form.querySelector('button[type="submit"]');
    boton.disabled = true;
    msg.textContent = 'Guardando...';

    const parche = {
      tracking_carrier: datos.carrier?.trim() || null,
      tracking_number: numero || null,
      tracking_url: datos.url?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    // La fecha de despacho la pone el primer numero de guia y no se reescribe al
    // corregir un dato: es cuando salio el paquete, no cuando se edito la fila.
    const order = allOrders.find((o) => o.id === orderId);
    if (numero && !order?.shipped_at) parche.shipped_at = new Date().toISOString();
    if (!numero) parche.shipped_at = null;

    const { error } = await supabase.from('orders').update(parche).eq('id', orderId);
    boton.disabled = false;

    if (error) {
      msg.textContent = `No se pudo guardar: ${error.message}`;
      console.error('[admin/pedidos] error al guardar la guia:', error);
      return;
    }

    Object.assign(order, parche);
    msg.textContent = 'Guia guardada. El cliente ya puede consultarla.';
    repaint();
  });
}
