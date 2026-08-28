import { Resend } from 'resend';
import { escapeHtml } from './escapeHtml.js';

function getClient() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('RESEND_API_KEY no esta configurado en las variables de entorno');
  }
  return new Resend(apiKey);
}

export async function sendOrderPaidEmail(order) {
  const resend = getClient();
  const to = process.env.NOTIFY_EMAIL_TO;
  if (!to) {
    throw new Error('NOTIFY_EMAIL_TO no esta configurado en las variables de entorno');
  }

  // Los datos del cliente vienen del checkout publico y se renderizan como HTML en la
  // bandeja del duenno: hay que escaparlos para evitar inyeccion (enlaces falsos,
  // ocultar el total real, etc.).
  const itemsHtml = order.items
    .map((it) => `<li>${it.qty} x ${escapeHtml(it.name)} - $${it.price.toLocaleString('es-CO')}</li>`)
    .join('');

  await resend.emails.send({
    from: 'Galaxy Detector Max <onboarding@resend.dev>',
    to,
    subject: `Nuevo pedido pagado #${order.orderId}`,
    html: `
      <h2>Pedido #${order.orderId} pagado</h2>
      <p><b>Cliente:</b> ${escapeHtml(order.customer.nombre)} - ${escapeHtml(order.customer.telefono)} - ${escapeHtml(order.customer.correo)}</p>
      <p><b>Envio:</b> ${escapeHtml(order.shipping.direccion)}, ${escapeHtml(order.shipping.ciudad)}, ${escapeHtml(order.shipping.departamento)}</p>
      <ul>${itemsHtml}</ul>
      <p><b>Total:</b> $${order.total.toLocaleString('es-CO')} COP</p>
    `,
  });
}
