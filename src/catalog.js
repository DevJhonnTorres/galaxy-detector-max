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

export async function mountCatalog(container, db, storage) {
  const { collection, query, where, getDocs } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );
  const { addItem } = await import('./cart.js');

  const q = query(collection(db, 'products'), where('active', '==', true));
  const snapshot = await getDocs(q);
  const products = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

  container.innerHTML = renderCatalog(products);

  container.querySelectorAll('.agregar-carrito').forEach((button) => {
    button.addEventListener('click', () => {
      const product = products.find((p) => p.id === button.dataset.id);
      if (product) {
        addItem(storage, { productId: product.id, name: product.name, price: product.price }, 1);
        button.textContent = 'Agregado ✓';
        setTimeout(() => { button.textContent = 'Agregar al carrito'; }, 1500);
      }
    });
  });
}
