import { supabase } from './supabase-client.js';
import { escapeHtml } from './escapeHtml.js';
import { mountBuyPage } from './checkout.js';

export function formatCop(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

export function renderProductSummary(product) {
  const image = product.images?.[0];
  return `
    ${image ? `<img class="buy-img" src="${escapeHtml(image)}" alt="${escapeHtml(product.name)}">` : ''}
    <div class="buy-info">
      <h2>${escapeHtml(product.name)}</h2>
      ${product.description ? `<p class="buy-desc">${escapeHtml(product.description)}</p>` : ''}
      <p class="buy-price">${formatCop(product.price)} <span>COP</span></p>
      <p class="buy-stock">${product.stock > 0 ? `${product.stock} unidades disponibles` : 'Agotado por ahora'}</p>
    </div>
  `;
}

export function renderTotal(price, qty) {
  return `${formatCop(price * qty)} COP`;
}

export async function mountBuy({ summaryEl, form, qtyInput, totalEl }) {
  const msg = form.querySelector('.checkout-msg');

  // Un solo producto en catalogo: se toma el activo mas antiguo en vez de pedirle al
  // cliente que elija. Si algun dia hay varios, esta es la linea que hay que cambiar.
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    summaryEl.innerHTML = '<p>No pudimos cargar el producto. Recarga la pagina.</p>';
    console.error('[comprar] error al cargar el producto:', error);
    return null;
  }
  if (!data) {
    summaryEl.innerHTML = '<p>No hay productos disponibles en este momento.</p>';
    form.hidden = true;
    return null;
  }

  summaryEl.innerHTML = renderProductSummary(data);

  if (data.stock <= 0) {
    form.hidden = true;
    msg.textContent = 'Producto agotado. Escribenos por WhatsApp para avisarte cuando vuelva.';
    return data;
  }

  qtyInput.max = data.stock;
  const pintarTotal = () => {
    const qty = Math.min(Math.max(1, Number(qtyInput.value) || 1), data.stock);
    qtyInput.value = qty;
    totalEl.textContent = renderTotal(data.price, qty);
  };
  qtyInput.addEventListener('input', pintarTotal);
  pintarTotal();

  mountBuyPage(form, data, qtyInput);
  return data;
}
