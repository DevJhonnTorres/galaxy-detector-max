import { MercadoPagoConfig, Preference, Payment } from 'mercadopago';

function getClient() {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken) {
    throw new Error('MP_ACCESS_TOKEN no esta configurado en las variables de entorno');
  }
  return new MercadoPagoConfig({ accessToken });
}

export async function createPreference({ orderId, items, backUrls, notificationUrl }) {
  const client = getClient();
  const preference = new Preference(client);
  const response = await preference.create({
    body: {
      items: items.map((it) => ({
        title: it.name,
        quantity: it.qty,
        unit_price: it.price,
        currency_id: 'COP',
      })),
      external_reference: orderId,
      back_urls: backUrls,
      auto_return: 'approved',
      notification_url: notificationUrl,
    },
  });
  return { id: response.id, initPoint: response.init_point };
}

export async function getPayment(paymentId) {
  const client = getClient();
  const payment = new Payment(client);
  return payment.get({ id: paymentId });
}
