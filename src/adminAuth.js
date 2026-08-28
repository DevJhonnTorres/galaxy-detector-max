import { auth } from './firebase-client.js';

export function decideRedirect(user, currentPath) {
  const isLoginPage = currentPath.endsWith('/login.html');
  if (!user && !isLoginPage) return '/admin/login.html';
  if (user && isLoginPage) return '/admin/productos.html';
  return null;
}

export function guardAdminPage(onAuthenticated) {
  return import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js').then(({ onAuthStateChanged }) => {
    onAuthStateChanged(auth, (user) => {
      const redirect = decideRedirect(user, window.location.pathname);
      if (redirect) {
        window.location.href = redirect;
      } else if (user) {
        onAuthenticated(user);
      }
    });
  });
}

export function mountLoginPage(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const msg = form.querySelector('.login-msg');
    try {
      const { signInWithEmailAndPassword } = await import(
        'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'
      );
      await signInWithEmailAndPassword(auth, data.correo, data.password);
      window.location.href = '/admin/productos.html';
    } catch (err) {
      msg.textContent = 'Correo o contraseña incorrectos.';
    }
  });
}
