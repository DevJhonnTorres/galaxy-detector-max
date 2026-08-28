export function buildOrderFromCart(cartItems, productsById) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return { ok: false, error: 'EMPTY_CART', message: 'El carrito esta vacio' };
  }

  const items = [];
  let total = 0;

  for (const cartItem of cartItems) {
    const qty = Number(cartItem.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: 'INVALID_QTY', message: `Cantidad invalida para ${cartItem.productId}` };
    }

    const product = productsById[cartItem.productId];
    if (!product) {
      return { ok: false, error: 'PRODUCT_NOT_FOUND', message: `Producto no encontrado: ${cartItem.productId}` };
    }
    if (!product.active) {
      return { ok: false, error: 'PRODUCT_INACTIVE', message: `Producto no disponible: ${product.name}` };
    }
    if (product.stock < qty) {
      return { ok: false, error: 'INSUFFICIENT_STOCK', message: `Stock insuficiente para: ${product.name}` };
    }

    items.push({ productId: cartItem.productId, name: product.name, price: product.price, qty });
    total += product.price * qty;
  }

  return { ok: true, items, total };
}
