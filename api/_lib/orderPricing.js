export function buildOrderFromCart(cartItems, productsById) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return { ok: false, error: 'EMPTY_CART', message: 'El carrito esta vacio' };
  }

  // El carrito del navegador agrupa duplicados, pero un atacante puede llamar la API
  // directamente con el mismo productId repetido para que cada linea pase la validacion
  // de stock por separado. Se suman las cantidades antes de validar.
  const coalesced = [];
  const indexByProductId = new Map();
  for (const cartItem of cartItems) {
    const qty = Number(cartItem.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: 'INVALID_QTY', message: `Cantidad invalida para ${cartItem.productId}` };
    }
    const existingIndex = indexByProductId.get(cartItem.productId);
    if (existingIndex === undefined) {
      indexByProductId.set(cartItem.productId, coalesced.length);
      coalesced.push({ productId: cartItem.productId, qty });
    } else {
      coalesced[existingIndex].qty += qty;
    }
  }

  const items = [];
  let total = 0;

  for (const cartItem of coalesced) {
    const { qty } = cartItem;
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
