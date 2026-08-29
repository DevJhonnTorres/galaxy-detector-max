import { sendOrderPaidEmail, sendCustomerReceiptEmail } from './_lib/resend.js';
import { resolveSiteUrl } from './_lib/siteUrl.js';

// Diagnostico de la configuracion de correo.
//
// Se protege exigiendo que quien llame ya sepa el valor de NOTIFY_EMAIL_TO. No es un
// secreto —es la direccion publica del negocio— pero basta para que un desconocido no
// pueda enumerar la configuracion ni usar esto para enviar correos. A cambio evita
// inventar otra variable de entorno solo para depurar.
//
// Uso: /api/diagnostico-correo?email=LA-DIRECCION-CONFIGURADA
export default async function handler(req, res) {
  const notifyTo = process.env.NOTIFY_EMAIL_TO;
  const solicitado = req.query?.email;

  if (!notifyTo || !solicitado || solicitado.trim().toLowerCase() !== notifyTo.trim().toLowerCase()) {
    // Mismo 404 tanto si la variable falta como si el correo no coincide: quien no
    // conoce la direccion no aprende nada de la respuesta.
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }

  const config = {
    NOTIFY_EMAIL_TO: notifyTo,
    MAIL_FROM: process.env.MAIL_FROM || '(sin configurar — se usa onboarding@resend.dev)',
    RESEND_API_KEY: process.env.RESEND_API_KEY
      ? `configurada (${process.env.RESEND_API_KEY.trim().slice(0, 3)}..., ${process.env.RESEND_API_KEY.trim().length} caracteres)`
      : 'SIN CONFIGURAR',
    SITE_URL: process.env.SITE_URL || `(deducida: ${resolveSiteUrl(req)})`,
  };

  const pedidoFalso = {
    orderId: '00000000-0000-0000-0000-0000deadbeef',
    items: [{ name: 'PRUEBA — Galaxy Detector Max', price: 300000, qty: 1 }],
    customer: { nombre: 'Prueba de diagnostico', telefono: '3178630954', correo: notifyTo },
    shipping: { direccion: 'Calle de prueba 123', ciudad: 'Ibague', departamento: 'Tolima', pais: 'Colombia' },
    total: 300000,
  };

  const [aviso, recibo] = await Promise.allSettled([
    sendOrderPaidEmail(pedidoFalso),
    sendCustomerReceiptEmail(pedidoFalso, resolveSiteUrl(req)),
  ]);

  res.status(200).json({
    config,
    envios: {
      avisoAlDueno: aviso.status === 'fulfilled' ? 'enviado' : `ERROR: ${aviso.reason?.message ?? aviso.reason}`,
      reciboAlCliente: recibo.status === 'fulfilled' ? 'enviado' : `ERROR: ${recibo.reason?.message ?? recibo.reason}`,
    },
    nota: 'Ambos correos de prueba van a NOTIFY_EMAIL_TO. Revisa tambien la carpeta de spam.',
  });
}
