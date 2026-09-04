// Menu movil.
//
// El CSS ocultaba .navlinks por debajo de 860px y esperaba un boton hamburguesa que
// no existia en el HTML: en celular no habia navegacion ni forma de llegar a comprar.
(function () {
  const nav = document.querySelector('body > header nav');
  if (!nav) return;

  const links = nav.querySelector('.navlinks');
  if (!links) return;

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'burger';
  boton.setAttribute('aria-label', 'Abrir menú');
  boton.setAttribute('aria-expanded', 'false');
  boton.innerHTML = '<span></span><span></span><span></span>';
  nav.appendChild(boton);

  // El CTA se duplica dentro del menu porque en movil la barra no tiene sitio para
  // el, y sin el no habria forma de llegar a comprar desde el telefono.
  //
  // La copia se crea solo cuando el menu esta activo, en vez de existir siempre y
  // taparse con CSS: si la hoja de estilos llega cacheada o tarda, un `display:none`
  // pendiente deja dos botones identicos a la vista en escritorio.
  const esMovil = () => window.matchMedia('(max-width: 860px)').matches;
  const cta = nav.querySelector('.nav-cta');

  const sincronizarCta = () => {
    const existente = links.querySelector('.menu-cta');
    if (esMovil()) {
      if (cta && !existente) {
        const copia = cta.cloneNode(true);
        copia.classList.remove('nav-cta');
        copia.classList.add('menu-cta');
        copia.addEventListener('click', () => cerrar());
        links.appendChild(copia);
      }
    } else if (existente) {
      existente.remove();
    }
  };

  function cerrar() {
    links.classList.remove('abierto');
    boton.setAttribute('aria-expanded', 'false');
    boton.setAttribute('aria-label', 'Abrir menú');
  }

  sincronizarCta();

  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    const abierto = links.classList.toggle('abierto');
    boton.setAttribute('aria-expanded', String(abierto));
    boton.setAttribute('aria-label', abierto ? 'Cerrar menú' : 'Abrir menú');
  });

  // Navegar dentro de la misma pagina debe cerrar el menu, o queda tapando el destino.
  links.querySelectorAll('a').forEach((a) => a.addEventListener('click', cerrar));

  // Tocar fuera cierra: es lo que espera cualquiera que haya usado un menu asi.
  document.addEventListener('click', (e) => {
    if (links.classList.contains('abierto') && !links.contains(e.target)) cerrar();
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrar(); });

  // Al pasar a escritorio el menu deja de tener sentido: se limpia el estado para no
  // dejar el scroll bloqueado tras girar el telefono.
  window.matchMedia('(min-width: 861px)').addEventListener('change', (e) => {
    if (e.matches) cerrar();
    sincronizarCta();
  });
})();
