import { supabase } from './supabase-client.js';
import { escapeHtml } from './escapeHtml.js';
import { mountBuyPage, validateCheckoutForm } from './checkout.js';
import {
  initializeWalletConnect,
  switchToEthereum,
  enviarPagoCripto,
  verifyEthereumPayment,
  esperarConfirmacion,
  signTestPayment,
} from './walletConnect.js';
import { copToUsdc, COP_PER_USD } from './copToUsdc.js';
import { MONEDAS, monedasDisponibles } from './monedasCripto.js';
import { leerTasa } from './adminAjustes.js';

const COMPANY_WALLET = '0x25C78aB3c1B399958C2709f72B3DE9E10f15739b';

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
  const cryptoBtn = document.getElementById('paymentEthereum');
  const msg = form.querySelector('.checkout-msg');
  if (!cryptoBtn) return;

  const chips = document.getElementById('monedaChips');
  const cajaMoneda = document.getElementById('cryptoMoneda');
  let connectedAccount = null;

  // Chips y no un <select>: el desplegable nativo lo pinta el sistema operativo con
  // sus propios colores, y sobre este fondo oscuro las opciones quedaban ilegibles.
  monedasDisponibles().forEach((moneda, indice) => {
    const etiqueta = document.createElement('label');
    etiqueta.className = 'moneda-chip';
    etiqueta.innerHTML = `
      <input type="radio" name="monedaCripto" value="${moneda.simbolo}"${indice === 0 ? ' checked' : ''}>
      <span class="moneda-chip-simbolo">${moneda.simbolo}</span>
      <span class="moneda-chip-nombre">${moneda.nombre}</span>`;
    chips?.append(etiqueta);
  });

  const monedaElegida = () =>
    chips?.querySelector('input[name="monedaCripto"]:checked')?.value || 'USDC';

  const totalCop = () => product.price * Math.max(1, Number(qtyInput.value) || 1);

  // Solo para enseñar la cifra: el importe que se cobra lo vuelve a calcular el
  // servidor con su propia lectura, asi que trastear esto en el navegador no abarata
  // nada.
  let tasa = COP_PER_USD;
  leerTasa().then((valor) => { tasa = valor; refrescar(); });

  // Con una stablecoin el importe se sabe aqui mismo (vale un dolar), pero el de ETH
  // depende del mercado y lo fija el servidor al crear la orden: prometer una cifra
  // ahora seria ensenar una y cobrar otra.
  const textoBoton = () => {
    const simbolo = monedaElegida();
    const moneda = MONEDAS[simbolo];
    return moneda?.estable
      ? `Pagar ${copToUsdc(totalCop(), tasa)} ${simbolo}`
      : `Pagar en ${simbolo}`;
  };

  const refrescar = () => {
    if (connectedAccount) cryptoBtn.textContent = textoBoton();
  };
  qtyInput.addEventListener('input', refrescar);
  chips?.addEventListener('change', refrescar);

  // El boton cobra al segundo clic: conectar la wallet y firmar el pago son dos
  // permisos distintos en MetaMask, y juntarlos deja al cliente sin ver cuanto paga.
  cryptoBtn.addEventListener('click', async (event) => {
    event.preventDefault();

    if (!connectedAccount) {
      cryptoBtn.disabled = true;
      msg.textContent = 'Conectando wallet...';

      const { account, error: connectError } = await initializeWalletConnect();
      if (connectError) {
        msg.textContent = connectError;
        cryptoBtn.disabled = false;
        return;
      }

      const { error: switchError } = await switchToEthereum();
      if (switchError) {
        msg.textContent = switchError;
        cryptoBtn.disabled = false;
        return;
      }

      connectedAccount = account;
      cryptoBtn.disabled = false;
      if (cajaMoneda) cajaMoneda.hidden = false;
      cryptoBtn.textContent = textoBoton();
      msg.textContent = `Wallet ${account.slice(0, 6)}...${account.slice(-4)} conectada en Base. Completa tus datos y pulsa "Pagar".`;
      return;
    }

    await handleEthereumPayment(form, product, qtyInput, msg, cryptoBtn, connectedAccount, monedaElegida());
  });
}

async function handleEthereumPayment(form, product, qtyInput, msg, cryptoBtn, account, simbolo) {
  const formData = Object.fromEntries(new FormData(form).entries());
  const { ok: datosOk, errors } = validateCheckoutForm(formData);
  if (!datosOk) {
    msg.textContent = Object.values(errors)[0];
    return;
  }

  const qty = Math.max(1, Number(qtyInput.value) || 1);

  cryptoBtn.disabled = true;
  msg.textContent = 'Creando orden...';

  try {
    const orderResponse = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paymentMethod: 'ethereum',
        currency: simbolo,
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
      const error = await orderResponse.json().catch(() => ({}));
      msg.textContent = `No pudimos crear la orden: ${error.message || orderResponse.status}`;
      cryptoBtn.disabled = false;
      return;
    }

    const { orderId, testMode, currency, amount } = await orderResponse.json();

    // El servidor decide si esto es una prueba: firmar no mueve fondos, asi que el
    // cliente no puede elegir esta rama para saldar su pedido sin pagar.
    if (testMode) {
      msg.textContent = 'Modo prueba: firma el mensaje en tu wallet (no se cobra nada)...';

      const { signature, error: signError } = await signTestPayment(orderId, account);
      if (signError) {
        msg.textContent = signError;
        cryptoBtn.disabled = false;
        return;
      }

      const { error: testError } = await verifyEthereumPayment({ orderId, signature });
      if (testError) {
        msg.textContent = testError;
        cryptoBtn.disabled = false;
        return;
      }

      msg.textContent = 'Prueba confirmada. Redirigiendo...';
      window.location.href = `/tienda/gracias.html?id=${orderId}`;
      return;
    }

    // Se cobra el importe que fijo el servidor, no uno recalculado aqui: si el precio
    // de ETH se movio entre la creacion de la orden y este momento, manda el grabado.
    msg.textContent = `Confirma el pago de ${amount} ${currency} en tu wallet...`;

    const { txHash, error: txError } = await enviarPagoCripto(COMPANY_WALLET, amount, currency, orderId);
    if (txError) {
      msg.textContent = txError;
      cryptoBtn.disabled = false;
      return;
    }

    msg.textContent = 'Pago enviado. Esperando confirmacion de la red...';

    const { error: verifyError } = await esperarConfirmacion(
      { txHash, orderId },
      {
        onEspera: (intento) => {
          msg.textContent = `Pago enviado. Esperando confirmacion de la red (${intento})...`;
        },
      },
    );

    if (verifyError) {
      // La transaccion ya salio: el cliente no debe reintentar y pagar dos veces.
      msg.textContent = `${verifyError}. Tu pago quedo registrado como ${txHash.slice(0, 12)}... — escribenos con ese codigo antes de volver a intentar.`;
      return;
    }

    msg.textContent = 'Pago confirmado. Redirigiendo...';
    window.location.href = `/tienda/gracias.html?id=${orderId}`;
  } catch (err) {
    console.error('[ethereum-payment] error:', err);
    msg.textContent = `Error: ${err.message}`;
    cryptoBtn.disabled = false;
  }
}
