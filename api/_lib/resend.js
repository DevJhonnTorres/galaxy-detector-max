import { Resend } from 'resend';
import { escapeHtml } from './escapeHtml.js';

function getClient() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('RESEND_API_KEY no esta configurado en las variables de entorno');
  }
  return new Resend(apiKey);
}

// Mientras no haya dominio propio verificado en Resend, el remitente es el de
// pruebas y solo puede escribir al dueño de la cuenta.
function getFrom() {
  return process.env.MAIL_FROM || 'Galaxy Detector Max <onboarding@resend.dev>';
}

export function formatCop(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

// Los ultimos 8 caracteres del uuid: suficiente para identificar el pedido por
// telefono, y mucho mas legible que el identificador completo.
export function shortRef(orderId) {
  return String(orderId || '').replace(/-/g, '').slice(-8).toUpperCase();
}

// Todo lo que viene del checkout es texto que escribio un desconocido y aqui se
// renderiza como HTML en una bandeja de entrada: hay que escaparlo entero.
function itemsTable(items = []) {
  const filas = items.map((it) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #eee;">
        <strong style="color:#111;">${escapeHtml(it.name)}</strong><br>
        <span style="color:#777;font-size:13px;">${formatCop(it.price)} c/u</span>
      </td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:center;color:#444;">${it.qty}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right;color:#111;white-space:nowrap;">
        ${formatCop((it.price || 0) * (it.qty || 0))}
      </td>
    </tr>
  `).join('');

  return `
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin:20px 0;">
      <thead>
        <tr style="color:#777;font-size:12px;text-transform:uppercase;letter-spacing:0.08em;">
          <th style="text-align:left;padding-bottom:8px;border-bottom:1px solid #ddd;">Producto</th>
          <th style="text-align:center;padding-bottom:8px;border-bottom:1px solid #ddd;">Cant.</th>
          <th style="text-align:right;padding-bottom:8px;border-bottom:1px solid #ddd;">Importe</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;
}

// Los filtros de spam penalizan un correo que solo trae HTML: una alternativa en
// texto plano es de los factores mas baratos para mejorar la entrega.
function itemsText(items = []) {
  return (items || [])
    .map((it) => `  ${it.qty} x ${it.name} — ${formatCop((it.price || 0) * (it.qty || 0))}`)
    .join('\n');
}

function shippingText(shipping = {}) {
  return [shipping.direccion, shipping.ciudad, shipping.departamento, shipping.codigoPostal, shipping.pais]
    .filter(Boolean)
    .join(', ') || 'Sin direccion registrada';
}

function shippingBlock(shipping = {}) {
  const linea = [shipping.direccion, shipping.ciudad, shipping.departamento, shipping.codigoPostal, shipping.pais]
    .filter(Boolean)
    .map((p) => escapeHtml(p))
    .join('<br>');
  return linea || 'Sin direccion registrada';
}

function wrapper(contenido) {
  return `
    <div style="background:#f5f5f7;padding:28px 16px;font-family:Helvetica,Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:32px 30px;">
        <div style="border-bottom:2px solid #d99a25;padding-bottom:14px;margin-bottom:24px;">
          <strong style="font-size:16px;letter-spacing:0.04em;color:#111;">GALAXY DETECTOR MAX</strong><br>
          <span style="font-size:11px;letter-spacing:0.14em;color:#999;text-transform:uppercase;">Technology of other world</span>
        </div>
        ${contenido}
        <p style="margin-top:28px;padding-top:18px;border-top:1px solid #eee;font-size:12px;color:#999;line-height:1.6;">
          Galaxy Detector Max &middot; WhatsApp 317 863 0954
        </p>
      </div>
    </div>
  `;
}

// ---------- Aviso al dueño: lo que hace falta para despachar ----------
export async function sendOrderPaidEmail(order) {
  const resend = getClient();
  const to = process.env.NOTIFY_EMAIL_TO;
  if (!to) {
    throw new Error('NOTIFY_EMAIL_TO no esta configurado en las variables de entorno');
  }

  const ref = shortRef(order.orderId);
  const cliente = order.customer || {};

  await resend.emails.send({
    from: getFrom(),
    to,
    replyTo: cliente.correo || undefined,
    subject: `Nuevo pedido pagado #${ref} — ${formatCop(order.total)} COP`,
    text: [
      `Pedido #${ref} pagado. Ya puedes preparar el envio.`,
      '',
      'ENVIAR A',
      `${cliente.nombre ?? ''}`,
      shippingText(order.shipping),
      `Tel: ${cliente.telefono ?? ''}`,
      `Correo: ${cliente.correo ?? ''}`,
      '',
      'ARTICULOS',
      itemsText(order.items),
      '',
      `TOTAL: ${formatCop(order.total)} COP`,
    ].join('\n'),
    html: wrapper(`
      <h2 style="margin:0 0 6px;font-size:19px;color:#111;">Pedido #${ref} pagado</h2>
      <p style="margin:0 0 22px;color:#666;font-size:14px;">Ya puedes preparar el envio.</p>

      <div style="background:#fafafa;border:1px solid #eee;border-radius:8px;padding:18px;margin-bottom:8px;">
        <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#999;margin-bottom:8px;">Enviar a</div>
        <div style="font-size:15px;color:#111;line-height:1.6;">
          <strong>${escapeHtml(cliente.nombre ?? '')}</strong><br>
          ${shippingBlock(order.shipping)}
        </div>
        <div style="margin-top:14px;padding-top:14px;border-top:1px solid #eee;font-size:14px;color:#444;line-height:1.6;">
          Tel: <strong>${escapeHtml(cliente.telefono ?? '')}</strong><br>
          Correo: ${escapeHtml(cliente.correo ?? '')}
        </div>
      </div>

      ${itemsTable(order.items)}

      <div style="text-align:right;font-size:17px;color:#111;">
        <strong>Total: ${formatCop(order.total)} COP</strong>
      </div>
    `),
  });
}

// ---------- Recibo al cliente ----------
export async function sendCustomerReceiptEmail(order, siteUrl) {
  const cliente = order.customer || {};
  if (!cliente.correo) return;

  const resend = getClient();
  const ref = shortRef(order.orderId);
  const enlace = siteUrl ? `${siteUrl}/tienda/gracias.html?id=${order.orderId}` : null;

  await resend.emails.send({
    from: getFrom(),
    to: cliente.correo,
    subject: `Confirmamos tu pedido #${ref} — Galaxy Detector Max`,
    text: [
      `Gracias por tu compra${cliente.nombre ? `, ${cliente.nombre}` : ''}.`,
      '',
      `Recibimos tu pago. Comprobante del pedido #${ref}.`,
      'Nos pondremos en contacto para coordinar la entrega.',
      '',
      'ARTICULOS',
      itemsText(order.items),
      '',
      'Envio: Gratis',
      `TOTAL: ${formatCop(order.total)} COP`,
      '',
      'DIRECCION DE ENVIO',
      shippingText(order.shipping),
      ...(enlace ? ['', `Ver tu comprobante: ${enlace}`] : []),
      '',
      'Galaxy Detector Max — WhatsApp 317 863 0954',
    ].join('\n'),
    html: wrapper(`
      <h2 style="margin:0 0 6px;font-size:19px;color:#111;">Gracias por tu compra${cliente.nombre ? `, ${escapeHtml(cliente.nombre)}` : ''}</h2>
      <p style="margin:0 0 22px;color:#666;font-size:14px;line-height:1.6;">
        Recibimos tu pago. Este es el comprobante de tu pedido
        <strong style="color:#111;">#${ref}</strong>. Nos pondremos en contacto para coordinar la entrega.
      </p>

      ${itemsTable(order.items)}

      <table style="width:100%;font-size:14px;color:#666;">
        <tr><td style="padding:4px 0;">Envio</td><td style="text-align:right;color:#d99a25;">Gratis</td></tr>
        <tr>
          <td style="padding:12px 0 0;border-top:1px solid #ddd;font-size:16px;color:#111;"><strong>Total</strong></td>
          <td style="padding:12px 0 0;border-top:1px solid #ddd;text-align:right;font-size:16px;color:#111;">
            <strong>${formatCop(order.total)} COP</strong>
          </td>
        </tr>
      </table>

      <div style="background:#fafafa;border:1px solid #eee;border-radius:8px;padding:18px;margin-top:24px;">
        <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#999;margin-bottom:8px;">Direccion de envio</div>
        <div style="font-size:14px;color:#444;line-height:1.6;">${shippingBlock(order.shipping)}</div>
      </div>

      ${enlace ? `
        <p style="margin-top:24px;text-align:center;">
          <a href="${escapeHtml(enlace)}" style="display:inline-block;background:#d99a25;color:#fff;text-decoration:none;padding:12px 26px;border-radius:6px;font-size:14px;">
            Ver mi comprobante
          </a>
        </p>` : ''}
    `),
  });
}
