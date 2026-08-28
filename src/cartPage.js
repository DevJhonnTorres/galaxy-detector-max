import { getCart, updateQty, removeItem, getTotal } from './cart.js';

export function renderCartTable(cart) {
  if (!cart.length) return '<p>El carrito esta vacio.</p>';
  const rows = cart
    .map(
      (it) => `
      <tr data-id="${it.productId}">
        <td>${it.name}</td>
        <td><input type="number" min="1" value="${it.qty}" class="cart-qty" data-id="${it.productId}"></td>
        <td>$${(it.price * it.qty).toLocaleString('es-CO')}</td>
        <td><button type="button" class="cart-remove" data-id="${it.productId}">Quitar</button></td>
      </tr>`
    )
    .join('');
  return `<table><thead><tr><th>Producto</th><th>Cantidad</th><th>Subtotal</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function mountCartPage(container, storage) {
  function repaint() {
    const cart = getCart(storage);
    container.innerHTML = `
      ${renderCartTable(cart)}
      <p style="font-weight:700;margin-top:20px;">Total: $${getTotal(cart).toLocaleString('es-CO')} COP</p>
      <a class="btn btn-gold" href="checkout.html">Ir a pagar</a>
    `;

    container.querySelectorAll('.cart-qty').forEach((input) => {
      input.addEventListener('change', () => {
        updateQty(storage, input.dataset.id, Number(input.value));
        repaint();
      });
    });
    container.querySelectorAll('.cart-remove').forEach((button) => {
      button.addEventListener('click', () => {
        removeItem(storage, button.dataset.id);
        repaint();
      });
    });
  }
  repaint();
}
