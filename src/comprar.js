import { supabase } from './supabase-client.js';
import { escapeHtml } from './escapeHtml.js';
import { mountBuyPage } from './checkout.js';
import {
  initializeWalletConnect,
  switchToEthereum,
  sendUSDCPayment,
  verifyEthereumPayment,
} from './walletConnect.js';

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

  setupPaymentMethods(form, data, qtyInput);
  mountBuyPage(form, data, qtyInput);
  return data;
}

function setupPaymentMethods(form, product, qtyInput) {
  const paymentRadios = form.querySelectorAll('input[name="paymentMethod"]');
  const ethereumPayment = document.getElementById('ethereumPayment');
  const stripePayment = document.getElementById('stripePayment');
  const connectWalletBtn = document.getElementById('connectWallet');
  const msg = form.querySelector('.checkout-msg');
  let connectedAccount = null;

  paymentRadios.forEach((radio) => {
    radio.addEventListener('change', (e) => {
      if (e.target.value === 'ethereum') {
        ethereumPayment.hidden = false;
        stripePayment.hidden = true;
      } else {
        ethereumPayment.hidden = true;
        stripePayment.hidden = false;
      }
    });
  });

  connectWalletBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    connectWalletBtn.disabled = true;
    msg.textContent = 'Conectando wallet...';

    const { account, error: connectError } = await initializeWalletConnect();
    if (connectError) {
      msg.textContent = connectError;
      connectWalletBtn.disabled = false;
      return;
    }

    const { ok: switched, error: switchError } = await switchToEthereum();
    if (switchError) {
      msg.textContent = switchError;
      connectWalletBtn.disabled = false;
      return;
    }

    connectedAccount = account;
    connectWalletBtn.textContent = `✓ Conectado: ${account.slice(0, 6)}...${account.slice(-4)}`;
    connectWalletBtn.disabled = true;
    msg.textContent = 'Wallet conectada. Completa el formulario y paga.';

    // Permitir pago cuando se envía el formulario
    form.addEventListener('submit', async (submitEvent) => {
      if (form.querySelector('input[name="paymentMethod"]:checked').value === 'ethereum') {
        submitEvent.preventDefault();
        await handleEthereumPayment(form, product, qtyInput, msg, connectedAccount);
      }
    });
  });
}

async function handleEthereumPayment(form, product, qtyInput, msg, account) {
  const formData = Object.fromEntries(new FormData(form).entries());
  const qty = Math.max(1, Number(qtyInput.value) || 1);
  const total = product.price * qty;

  msg.textContent = 'Creando orden...';

  try {
    const orderResponse = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ productId: product.id, qty }],
        customer: {
          nombre: formData.nombre,
          telefono: formData.telefono,
          correo: formData.correo,
        },
        shipping: {
          direccion: formData.direccion,
          ciudad: formData.ciudad,
          departamento: formData.departamento,
          codigoPostal: formData.codigoPostal || '',
          pais: 'Colombia',
        },
      }),
    });

    if (!orderResponse.ok) {
      const error = await orderResponse.json();
      msg.textContent = `Error: ${error.message || 'No se pudo crear la orden'}`;
      return;
    }

    const { orderId } = await orderResponse.json();
    msg.textContent = 'Enviando pago en USDC...';

    const { txHash, error: txError } = await sendUSDCPayment(
      process.env.REACT_APP_COMPANY_WALLET || '0x' + 'your_wallet_here',
      total,
      orderId,
    );

    if (txError) {
      msg.textContent = `Error: ${txError}`;
      return;
    }

    msg.textContent = 'Verificando pago... (puede tomar 1-2 minutos)';

    const { ok, error: verifyError } = await verifyEthereumPayment(txHash, orderId);
    if (verifyError) {
      msg.textContent = `Error en verificación: ${verifyError}`;
      return;
    }

    msg.textContent = '✓ ¡Pago confirmado! Redirigiendo...';
    setTimeout(() => {
      window.location.href = `/tienda/confirmacion.html?orderId=${orderId}`;
    }, 2000);
  } catch (err) {
    console.error('[ethereum-payment] error:', err);
    msg.textContent = `Error: ${err.message}`;
  }
}
