import Stripe from 'stripe';

let client = null;

function getClient() {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY no esta configurado en las variables de entorno');
  }
  client = new Stripe(key);
  return client;
}

// El peso colombiano NO es una moneda de cero decimales en Stripe: los montos viajan
// en centavos. Sin este x100 se cobraria la centesima parte del precio.
// https://docs.stripe.com/currencies
export function copToMinorUnits(pesos) {
  if (!Number.isInteger(pesos) || pesos <= 0) {
    throw new Error('El precio en COP debe ser un entero positivo');
  }
  return pesos * 100;
}

export async function createCheckoutSession({ orderId, items, customerEmail, successUrl, cancelUrl }) {
  const stripe = getClient();

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: items.map((item) => ({
      price_data: {
        currency: 'cop',
        product_data: { name: item.name },
        unit_amount: copToMinorUnits(item.price),
      },
      quantity: item.qty,
    })),
    // El id del pedido viaja por dos vias porque el webhook lee la que tenga:
    // metadata es la que sobrevive a todos los tipos de evento.
    client_reference_id: orderId,
    metadata: { orderId },
    payment_intent_data: { metadata: { orderId } },
    customer_email: customerEmail || undefined,
    success_url: successUrl,
    cancel_url: cancelUrl,
  });

  return { id: session.id, url: session.url };
}

export async function retrieveCheckoutSession(sessionId) {
  const stripe = getClient();
  return stripe.checkout.sessions.retrieve(sessionId);
}

// La firma se verifica contra el cuerpo crudo: cualquier reserializacion del JSON
// cambia bytes y la invalida.
export function buildWebhookEvent(rawBody, signature) {
  const stripe = getClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('STRIPE_WEBHOOK_SECRET no esta configurado en las variables de entorno');
  }
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}
