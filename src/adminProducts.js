import { db } from './firebase-client.js';

export function validateProductForm(data) {
  const errors = {};
  if (!data.name?.trim()) errors.name = 'El nombre es obligatorio';
  if (!data.slug?.trim()) errors.slug = 'El slug es obligatorio';
  const price = Number(data.price);
  if (!Number.isFinite(price) || price <= 0) errors.price = 'El precio debe ser un numero positivo';
  const stock = Number(data.stock);
  if (!Number.isInteger(stock) || stock < 0) errors.stock = 'El stock debe ser un entero mayor o igual a 0';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function renderProductRow(product) {
  return `
    <tr data-id="${product.id}">
      <td>${product.name}</td>
      <td>$${(Number(product.price) || 0).toLocaleString('es-CO')}</td>
      <td>${product.stock}</td>
      <td>${product.active ? 'Activo' : 'Inactivo'}</td>
      <td>
        <button type="button" class="edit-product" data-id="${product.id}">Editar</button>
        <button type="button" class="toggle-active" data-id="${product.id}">${product.active ? 'Desactivar' : 'Activar'}</button>
      </td>
    </tr>
  `;
}

export async function mountProductsPage(container, form) {
  const { collection, addDoc, getDocs, doc, updateDoc, serverTimestamp } = await import(
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
  );

  let products = [];
  const submitButton = form.querySelector('button[type="submit"]');
  const idInput = form.querySelector('input[name="productId"]');

  function resetFormToCreateMode() {
    form.reset();
    idInput.value = '';
    submitButton.textContent = 'Agregar producto';
  }

  async function repaint() {
    try {
      const snapshot = await getDocs(collection(db, 'products'));
      products = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      container.innerHTML = products.map(renderProductRow).join('') || '<tr><td colspan="5">Sin productos aun.</td></tr>';
    } catch (err) {
      container.innerHTML = '<tr><td colspan="5">Error al cargar productos.</td></tr>';
      return;
    }

    container.querySelectorAll('.toggle-active').forEach((button) => {
      button.addEventListener('click', async () => {
        const product = products.find((p) => p.id === button.dataset.id);
        await updateDoc(doc(db, 'products', product.id), { active: !product.active, updatedAt: serverTimestamp() });
        repaint();
      });
    });

    container.querySelectorAll('.edit-product').forEach((button) => {
      button.addEventListener('click', () => {
        const product = products.find((p) => p.id === button.dataset.id);
        idInput.value = product.id;
        form.elements.name.value = product.name;
        form.elements.slug.value = product.slug;
        form.elements.description.value = product.description || '';
        form.elements.price.value = product.price;
        form.elements.stock.value = product.stock;
        form.elements.imageUrl.value = product.images?.[0] || '';
        submitButton.textContent = 'Guardar cambios';
        form.scrollIntoView({ behavior: 'smooth' });
      });
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const { ok, errors } = validateProductForm(data);
    const msg = form.querySelector('.product-msg');
    if (!ok) {
      msg.textContent = Object.values(errors)[0];
      return;
    }

    const payload = {
      name: data.name,
      slug: data.slug,
      description: data.description || '',
      price: Number(data.price),
      stock: Number(data.stock),
      images: data.imageUrl ? [data.imageUrl] : [],
      updatedAt: serverTimestamp(),
    };

    try {
      if (data.productId) {
        await updateDoc(doc(db, 'products', data.productId), payload);
        msg.textContent = 'Producto actualizado.';
      } else {
        await addDoc(collection(db, 'products'), { ...payload, active: true, createdAt: serverTimestamp() });
        msg.textContent = 'Producto creado.';
      }
    } catch (err) {
      msg.textContent = 'No se pudo guardar el producto. Intenta de nuevo.';
      return;
    }

    resetFormToCreateMode();
    repaint();
  });

  repaint();
}
