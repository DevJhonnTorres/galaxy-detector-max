import { payWithBase, waitForConfirmation } from './basePayClient.js';

export function validateCheckoutForm(data) {
  const errors = {};
  if (!data.nombre?.trim()) errors.nombre = 'El nombre es obligatorio';
  if (!data.telefono?.trim()) errors.telefono = 'El telefono es obligatorio';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.correo || '');
  if (!emailOk) errors.correo = 'Correo invalido';
  if (!data.direccion?.trim()) errors.direccion = 'La direccion es obligatoria';
  if (!data.ciudad?.trim()) errors.ciudad = 'La ciudad es obligatoria';
  if (!data.departamento?.trim()) errors.departamento = 'El departamento es obligatorio';
  return { ok: Object.keys(errors).length === 0, errors };
}

// `getItems` devuelve que se esta comprando, en vez de leerlo de un carrito: con un
// solo producto en catalogo la compra es directa y no hay carrito que consultar.
export function mountCheckoutPage(form, { getItems, emptyMessage = 'No hay nada que comprar.' }) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    // Los dos botones envian el mismo formulario; el metodo lo decide cual se pulso.
    const paymentMethod = event.submitter?.dataset.method === 'basepay' ? 'basepay' : 'mercadopago';
    const data = Object.fromEntries(new FormData(form).entries());
    const { ok, errors } = validateCheckoutForm(data);

    const msg = form.querySelector('.checkout-msg');
    if (!ok) {
      msg.textContent = Object.values(errors)[0];
      return;
    }

    const items = getItems();
    if (!items.length) {
      msg.textContent = emptyMessage;
      return;
    }

    msg.textContent = 'Procesando pedido...';
    const response = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: items.map((it) => ({ productId: it.productId, qty: it.qty })),
        customer: { nombre: data.nombre, telefono: data.telefono, correo: data.correo },
        shipping: {
          direccion: data.direccion,
          ciudad: data.ciudad,
          departamento: data.departamento,
          codigoPostal: data.codigoPostal || '',
          pais: 'Colombia',
        },
        paymentMethod,
      }),
    });

    if (!response.ok) {
      // Mostrar el motivo real: un carrito invalido, una falla de configuracion y una
      // caida de la pasarela se ven identicos con un mensaje generico.
      const detalle = await response.json().catch(() => ({}));
      msg.textContent = detalle.message
        ? `No pudimos procesar tu pedido: ${detalle.message}`
        : `No pudimos procesar tu pedido (${detalle.error || response.status}). Intenta de nuevo.`;
      console.error('[checkout] error al crear el pedido:', response.status, detalle);
      return;
    }

    const orden = await response.json();

    if (paymentMethod === 'basepay') {
      await pagarConBase(orden, msg);
      return;
    }

    window.location.href = orden.initPoint;
  });
}

export function mountBuyPage(form, product, qtyInput) {
  mountCheckoutPage(form, {
    getItems: () => {
      const qty = Math.max(1, Number(qtyInput?.value) || 1);
      return [{ productId: product.id, qty }];
    },
    emptyMessage: 'No hay unidades disponibles en este momento.',
  });
}

async function pagarConBase({ orderId, usdcAmount, recipient, testnet }, msg) {
  let txId;
  try {
    msg.textContent = `Abriendo Base Pay por ${usdcAmount} USDC...`;
    txId = await payWithBase({ amount: usdcAmount, to: recipient, testnet });
  } catch (err) {
    // Cancelar en la billetera es lo mas comun aqui, y no es un fallo del pedido.
    msg.textContent = 'El pago con Base Pay no se completo. Puedes intentarlo de nuevo.';
    console.error('[checkout] Base Pay:', err);
    return;
  }

  msg.textContent = 'Confirmando el pago en la red Base...';
  const result = await waitForConfirmation({ orderId, txId });

  if (result.status === 'paid') {
    window.location.href = `/tienda/gracias.html?id=${orderId}`;
    return;
  }
  if (result.status === 'pending') {
    // La transaccion sigue viva: la pagina de estado es la fuente de verdad.
    window.location.href = `/tienda/gracias.html?id=${orderId}`;
    return;
  }

  msg.textContent = result.message
    ? `El pago no se pudo confirmar: ${result.message}`
    : 'El pago no se pudo confirmar. Escribenos con el numero de tu pedido.';
  console.error('[checkout] Base Pay sin confirmar:', result, 'pedido:', orderId);
}
