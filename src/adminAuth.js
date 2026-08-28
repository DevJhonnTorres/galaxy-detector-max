import { supabase } from './supabase-client.js';

export function decideRedirect(user, currentPath) {
  const isLoginPage = currentPath.endsWith('/login.html');
  if (!user && !isLoginPage) return '/admin/login.html';
  if (user && isLoginPage) return '/admin/productos.html';
  return null;
}

export async function guardAdminPage(onAuthenticated) {
  const { data } = await supabase.auth.getSession();
  const user = data?.session?.user ?? null;

  const redirect = decideRedirect(user, window.location.pathname);
  if (redirect) {
    window.location.href = redirect;
    return;
  }
  if (user) onAuthenticated(user);
}

export function mountLoginPage(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const msg = form.querySelector('.login-msg');

    const { error } = await supabase.auth.signInWithPassword({
      email: data.correo,
      password: data.password,
    });

    if (error) {
      msg.textContent = 'Correo o contraseña incorrectos.';
      return;
    }
    window.location.href = '/admin/productos.html';
  });
}
