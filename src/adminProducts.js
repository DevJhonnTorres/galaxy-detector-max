import { supabase } from './supabase-client.js';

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
  let products = [];
  const submitButton = form.querySelector('button[type="submit"]');
  const idInput = form.querySelector('input[name="productId"]');

  function resetFormToCreateMode() {
    form.reset();
    submitButton.textContent = 'Agregar producto';
  }

  async function repaint() {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      container.innerHTML = '<tr><td colspan="5">Error al cargar productos.</td></tr>';
      return;
    }

    products = data ?? [];
    container.innerHTML = products.map(renderProductRow).join('') || '<tr><td colspan="5">Sin productos aun.</td></tr>';

    container.querySelectorAll('.toggle-active').forEach((button) => {
      button.addEventListener('click', async () => {
        const product = products.find((p) => p.id === button.dataset.id);
        const { error: toggleError } = await supabase
          .from('products')
          .update({ active: !product.active, updated_at: new Date().toISOString() })
          .eq('id', product.id);
        if (!toggleError) repaint();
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
      updated_at: new Date().toISOString(),
    };

    const { error } = data.productId
      ? await supabase.from('products').update(payload).eq('id', data.productId)
      : await supabase.from('products').insert({ ...payload, active: true });

    if (error) {
      // Mostrar la causa real: sin esto, un fallo de permisos (RLS) y uno de red
      // se ven identicos y no hay forma de diagnosticar desde la interfaz.
      msg.textContent = `No se pudo guardar el producto: ${error.message}`;
      console.error('[admin/productos] error al guardar:', error);
      return;
    }

    msg.textContent = data.productId ? 'Producto actualizado.' : 'Producto creado.';
    resetFormToCreateMode();
    repaint();
  });

  repaint();
}
