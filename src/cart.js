const CART_KEY = 'gdm_cart';

function readCart(storage) {
  const raw = storage.getItem(CART_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCart(storage, cart) {
  storage.setItem(CART_KEY, JSON.stringify(cart));
}

export function getCart(storage) {
  return readCart(storage);
}

export function addItem(storage, product, qty = 1) {
  const cart = readCart(storage);
  const existing = cart.find((it) => it.productId === product.productId);
  if (existing) {
    existing.qty += qty;
  } else {
    cart.push({ productId: product.productId, name: product.name, price: product.price, qty });
  }
  writeCart(storage, cart);
  return cart;
}

export function updateQty(storage, productId, qty) {
  let cart = readCart(storage);
  if (qty <= 0) {
    cart = cart.filter((it) => it.productId !== productId);
  } else {
    const item = cart.find((it) => it.productId === productId);
    if (item) item.qty = qty;
  }
  writeCart(storage, cart);
  return cart;
}

export function removeItem(storage, productId) {
  return updateQty(storage, productId, 0);
}

export function clearCart(storage) {
  writeCart(storage, []);
  return [];
}

export function getTotal(cart) {
  return cart.reduce((sum, it) => sum + it.price * it.qty, 0);
}
