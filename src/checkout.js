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
  const submitButtons = form.querySelectorAll('button[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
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

    // Verificar si se eligió pago con Ethereum (no procesar Stripe aquí)
    const paymentMethod = form.querySelector('input[name="paymentMethod"]:checked')?.value;
    if (paymentMethod === 'ethereum') {
      // El pago con Ethereum se maneja en setupPaymentMethods
      return;
    }

    // Bloquear el boton evita el doble clic que crearia dos pedidos por una compra.
    submitButtons.forEach((b) => { b.disabled = true; });
    msg.textContent = 'Procesando pedido...';

    let response;
    try {
      response = await fetch('/api/create-order', {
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
        }),
      });
    } catch (err) {
      submitButtons.forEach((b) => { b.disabled = false; });
      msg.textContent = 'No pudimos conectar con el servidor. Revisa tu conexion e intenta de nuevo.';
      console.error('[checkout] fallo de red:', err);
      return;
    }

    if (!response.ok) {
      // Mostrar el motivo real: un carrito invalido, una falla de configuracion y una
      // caida de la pasarela se ven identicos con un mensaje generico.
      submitButtons.forEach((b) => { b.disabled = false; });
      const detalle = await response.json().catch(() => ({}));
      msg.textContent = detalle.message
        ? `No pudimos procesar tu pedido: ${detalle.message}`
        : `No pudimos procesar tu pedido (${detalle.error || response.status}). Intenta de nuevo.`;
      console.error('[checkout] error al crear el pedido:', response.status, detalle);
      return;
    }

    const { checkoutUrl } = await response.json();
    msg.textContent = 'Abriendo la pasarela de pago...';
    window.location.href = checkoutUrl;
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
