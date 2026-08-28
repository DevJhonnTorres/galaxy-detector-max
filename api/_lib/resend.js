import { Resend } from 'resend';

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

  const itemsHtml = order.items
    .map((it) => `<li>${it.qty} x ${it.name} - $${it.price.toLocaleString('es-CO')}</li>`)
    .join('');

  await resend.emails.send({
    from: 'Galaxy Detector Max <onboarding@resend.dev>',
    to,
    subject: `Nuevo pedido pagado #${order.orderId}`,
    html: `
      <h2>Pedido #${order.orderId} pagado</h2>
      <p><b>Cliente:</b> ${order.customer.nombre} - ${order.customer.telefono} - ${order.customer.correo}</p>
      <p><b>Envio:</b> ${order.shipping.direccion}, ${order.shipping.ciudad}, ${order.shipping.departamento}</p>
      <ul>${itemsHtml}</ul>
      <p><b>Total:</b> $${order.total.toLocaleString('es-CO')} COP</p>
    `,
  });
}
