import { supabase } from './supabase-client.js';
import { mountOrdersPage } from './adminOrders.js';
import { mountProductsPage } from './adminProducts.js';
import { mountAjustesPage } from './adminAjustes.js';

// El panel entero vive en una sola URL: login, resumen, pedidos y productos. Cambiar
// de pestaña no recarga ni vuelve a consultar la base, y el ingreso deja de ser una
// pagina aparte a la que redirigir.
export function mountTabs(root = document) {
  const tabs = [...root.querySelectorAll('.tab')];
  const paneles = [...root.querySelectorAll('.tab-panel')];

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      paneles.forEach((p) => { p.hidden = p.dataset.panel !== tab.dataset.tab; });
    });
  });
}

export async function mountAdminPanel() {
  const loginView = document.getElementById('loginView');
  const panelView = document.getElementById('panelView');
  const logout = document.getElementById('logout');
  const loginForm = document.getElementById('loginForm');

  const { data } = await supabase.auth.getSession();
  const sesion = data?.session ?? null;

  if (!sesion) {
    loginView.hidden = false;
    wireLogin(loginForm);
    return;
  }

  panelView.hidden = false;
  logout.hidden = false;
  logout.addEventListener('click', async () => {
    await supabase.auth.signOut();
    window.location.reload();
  });

  mountTabs();

  // Los contadores dicen cuanto hay detras de cada pestaña sin tener que abrirla.
  pintarContadores();

  mountOrdersPage(
    document.getElementById('ordersTable'),
    document.getElementById('statusFilter'),
    {
      statsEl: document.getElementById('stats'),
      chartEl: document.getElementById('chart'),
      topEl: document.getElementById('topProducts'),
      granularitySelect: document.getElementById('granularity'),
      searchInput: document.getElementById('search'),
    },
  );

  mountProductsPage(
    document.getElementById('productsTable'),
    document.getElementById('productForm'),
  );

  mountAjustesPage();
}

async function pintarContadores() {
  const [pedidos, productos] = await Promise.all([
    supabase.from('orders').select('id', { count: 'exact', head: true }),
    supabase.from('products').select('id', { count: 'exact', head: true }),
  ]);

  const poner = (tab, n) => {
    if (n === null || n === undefined) return;
    const el = document.querySelector(`.tab[data-tab="${tab}"]`);
    if (el && !el.querySelector('.tab-count')) {
      el.insertAdjacentHTML('beforeend', `<span class="tab-count">${n}</span>`);
    }
  };
  poner('pedidos', pedidos.count);
  poner('productos', productos.count);
}

function wireLogin(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const datos = Object.fromEntries(new FormData(form).entries());
    const msg = form.querySelector('.login-msg');
    const boton = form.querySelector('button[type="submit"]');

    boton.disabled = true;
    msg.textContent = 'Entrando...';

    const { error } = await supabase.auth.signInWithPassword({
      email: datos.correo,
      password: datos.password,
    });

    if (error) {
      boton.disabled = false;
      msg.textContent = 'Correo o contraseña incorrectos.';
      return;
    }
    // Recargar en vez de montar el panel aqui: el arranque es el mismo camino para
    // una sesion recien creada y para una que ya existia.
    window.location.reload();
  });
}
