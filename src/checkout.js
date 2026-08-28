import { getCart } from './cart.js';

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

export function mountCheckoutPage(form, storage) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const { ok, errors } = validateCheckoutForm(data);

    const msg = form.querySelector('.checkout-msg');
    if (!ok) {
      msg.textContent = Object.values(errors)[0];
      return;
    }

    const cart = getCart(storage);
    if (!cart.length) {
      msg.textContent = 'Tu carrito esta vacio.';
      return;
    }

    msg.textContent = 'Procesando pedido...';
    const response = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: cart.map((it) => ({ productId: it.productId, qty: it.qty })),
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

    // El carrito NO se vacia aqui: si el pago se rechaza o el cliente abandona el
    // checkout, tiene que poder volver e intentar de nuevo. Se vacia en la pagina de
    // confirmacion, solo cuando el pedido quedo pagado (ver src/orderConfirmation.js).
    const { initPoint } = await response.json();
    window.location.href = initPoint;
  });
}
