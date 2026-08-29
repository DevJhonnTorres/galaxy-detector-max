import { clearCart } from './cart.js';
import { escapeHtml } from './escapeHtml.js';

const ESTADOS = {
  paid:      { etiqueta: 'Pagado',            clase: 'ok',   nota: 'Recibimos tu pago. Nos pondremos en contacto para coordinar la entrega.' },
  pending:   { etiqueta: 'Pendiente de pago', clase: 'wait', nota: 'Aun no confirmamos tu pago. Si ya pagaste, actualiza esta pagina en unos minutos.' },
  rejected:  { etiqueta: 'Pago rechazado',    clase: 'bad',  nota: 'El pago no se completo. No se te ha cobrado nada.' },
  cancelled: { etiqueta: 'Cancelado',         clase: 'bad',  nota: 'El proceso de pago se cancelo. No se te ha cobrado nada.' },
  failed:    { etiqueta: 'Fallido',           clase: 'bad',  nota: 'Hubo un problema al procesar el pedido. Escribenos y lo resolvemos.' },
};

export function formatCop(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' });
}

// Un uuid completo no le dice nada a nadie por telefono. Los ultimos 8 caracteres en
// mayuscula son suficientes para identificar el pedido en una conversacion.
export function shortRef(orderId) {
  return String(orderId || '').replace(/-/g, '').slice(-8).toUpperCase();
}

export function renderOrderSummary(order) {
  if (!order) {
    return `
      <div class="receipt-empty">
        <h1>No encontramos tu pedido</h1>
        <p>Revisa el enlace que te enviamos, o escribenos por WhatsApp con tu numero de pedido.</p>
      </div>
    `;
  }

  const estado = ESTADOS[order.status] || { etiqueta: order.status, clase: 'wait', nota: '' };
  const cliente = order.customer || {};
  const envio = order.shipping || {};

  const filas = (order.items || []).map((it) => `
    <tr>
      <td>
        <span class="r-item-name">${escapeHtml(it.name)}</span>
        <span class="r-item-unit">${formatCop(it.price)} c/u</span>
      </td>
      <td class="r-qty">${it.qty}</td>
      <td class="r-amount">${formatCop((it.price || 0) * (it.qty || 0))}</td>
    </tr>
  `).join('');

  const lineaEnvio = [envio.direccion, envio.ciudad, envio.departamento, envio.codigoPostal, envio.pais]
    .filter(Boolean)
    .map((parte) => escapeHtml(parte))
    .join('<br>');

  // El seguimiento solo aparece cuando existe: un bloque vacio prometiendo
  // "proximamente" genera mas consultas de las que evita.
  const t = order.tracking;
  const seguimiento = t ? `
    <div class="r-track">
      <div class="r-track-head">
        <span>Envio en camino</span>
        ${t.shippedAt ? `<span class="r-track-date">Despachado el ${escapeHtml(formatDate(t.shippedAt))}</span>` : ''}
      </div>
      <p>
        ${t.carrier ? `<strong>${escapeHtml(t.carrier)}</strong><br>` : ''}
        Guia: <strong class="r-track-num">${escapeHtml(t.number)}</strong>
      </p>
      ${t.url ? `<a class="r-track-link" href="${escapeHtml(t.url)}" target="_blank" rel="noopener">Seguir mi envio</a>` : ''}
    </div>
  ` : '';

  return `
    <article class="receipt">
      <header class="r-head">
        <div class="r-brand">
          <img src="../images/logo.jpg" alt="">
          <div>
            <strong>GALAXY DETECTOR MAX</strong>
            <span>Technology of other world</span>
          </div>
        </div>
        <div class="r-meta">
          <span class="r-badge ${estado.clase}">${escapeHtml(estado.etiqueta)}</span>
          <div class="r-ref">
            <span>Pedido</span>
            <strong>#${shortRef(order.orderId)}</strong>
          </div>
          ${order.createdAt ? `<div class="r-date">${escapeHtml(formatDate(order.createdAt))}</div>` : ''}
        </div>
      </header>

      ${estado.nota ? `<p class="r-note ${estado.clase}">${escapeHtml(estado.nota)}</p>` : ''}
      ${seguimiento}

      <div class="r-cols">
        <section>
          <h3>Datos de contacto</h3>
          <p>
            <strong>${escapeHtml(cliente.nombre ?? '')}</strong><br>
            ${escapeHtml(cliente.correo ?? '')}<br>
            ${escapeHtml(cliente.telefono ?? '')}
          </p>
        </section>
        <section>
          <h3>Direccion de envio</h3>
          <p>${lineaEnvio || 'Sin direccion registrada'}</p>
        </section>
      </div>

      <table class="r-table">
        <thead>
          <tr><th>Producto</th><th class="r-qty">Cant.</th><th class="r-amount">Importe</th></tr>
        </thead>
        <tbody>${filas}</tbody>
        <tfoot>
          <tr>
            <td colspan="2">Subtotal</td>
            <td class="r-amount">${formatCop(order.total)}</td>
          </tr>
          <tr>
            <td colspan="2">Envio</td>
            <td class="r-amount r-free">Gratis</td>
          </tr>
          <tr class="r-total">
            <td colspan="2">Total</td>
            <td class="r-amount">${formatCop(order.total)} COP</td>
          </tr>
        </tfoot>
      </table>

      <footer class="r-foot">
        <p>Guarda este comprobante. Para cualquier consulta escribenos por WhatsApp al <strong>317 863 0954</strong> indicando el numero de pedido <strong>#${shortRef(order.orderId)}</strong>.</p>
      </footer>
    </article>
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
