import { supabase } from './supabase-client.js';

export function renderProductCard(product) {
  const image = product.images?.[0] ?? '';
  return `
    <article class="feat-card" data-id="${product.id}">
      <img src="${image}" alt="${product.name}" style="width:100%;border-radius:8px;margin-bottom:12px;">
      <h3>${product.name}</h3>
      <p>${product.description ?? ''}</p>
      <p class="precio" style="font-weight:700;font-size:20px;">$${(Number(product.price) || 0).toLocaleString('es-CO')} COP</p>
      <button type="button" class="btn btn-gold agregar-carrito" data-id="${product.id}">Agregar al carrito</button>
    </article>
  `;
}

export function renderCatalog(products) {
  if (!products.length) return '<p>No hay productos disponibles por ahora.</p>';
  return products.map(renderProductCard).join('');
}

export async function mountCatalog(container, storage) {
  const { addItem } = await import('./cart.js');

  // La politica RLS ya filtra por `active = true`, pero se pide explicito para
  // no depender de la politica y dejar la intencion visible en el codigo.
  const { data: products, error } = await supabase
    .from('products')
    .select('*')
    .eq('active', true);

  if (error) {
    container.innerHTML = '<p>No pudimos cargar los productos. Intenta de nuevo mas tarde.</p>';
    return;
  }

  const list = products ?? [];
  container.innerHTML = renderCatalog(list);

  container.querySelectorAll('.agregar-carrito').forEach((button) => {
    button.addEventListener('click', () => {
      const product = list.find((p) => p.id === button.dataset.id);
      if (product) {
        addItem(storage, { productId: product.id, name: product.name, price: product.price }, 1);
        button.textContent = 'Agregado ✓';
        setTimeout(() => { button.textContent = 'Agregar al carrito'; }, 1500);
      }
    });
  });
}
