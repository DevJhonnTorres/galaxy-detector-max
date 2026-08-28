// Revelado de elementos al entrar en pantalla.
//
// Los objetivos se marcan desde aqui y no en el HTML: son decenas de elementos en
// seis paginas, y mantenerlos a mano en el marcado se desincroniza al primer cambio.
//
// El estado inicial (invisible) lo activa la clase `js-anim` que el <head> pone en
// <html>. Si el JS no carga, esa clase nunca aparece y todo se ve normal: la pagina
// nunca depende de este archivo para mostrar su contenido.
(function () {
  const SELECTORES = [
    '.docs-head', '.features-head', '.gallery-head', '.testi-head',
    '.docs-block > h3', '.docs-p',
    '.doc-sys', '.doc-col', '.doc-steps li', '.doc-factor', '.doc-faq details',
    '.doc-chips', '.doc-highlight', '.doc-table-wrap', '.doc-warning', '.docs-cta',
    '.feat-card', '.g-card', '.testi-card', '.social-row', '.video-card',
    '.fv-head', '.fv-frame',
    '.diff-text', '.radar-wrap', '.contact-info', '#contactForm',
  ];

  const objetivos = document.querySelectorAll(SELECTORES.join(','));
  if (!objetivos.length) return;

  // Sin IntersectionObserver no hay animacion, pero tampoco contenido oculto.
  if (!('IntersectionObserver' in window)) {
    document.documentElement.classList.remove('js-anim');
    return;
  }

  objetivos.forEach((el) => el.classList.add('reveal'));

  // Los elementos de una misma fila entran escalonados en vez de todos a la vez.
  // El retraso se reinicia por grupo para que una lista larga no acumule un segundo
  // de espera en su ultimo elemento.
  let anterior = null;
  let indice = 0;
  objetivos.forEach((el) => {
    if (el.parentElement !== anterior) {
      anterior = el.parentElement;
      indice = 0;
    }
    if (indice > 0) el.style.transitionDelay = `${Math.min(indice, 4) * 70}ms`;
    indice += 1;
  });

  const observador = new IntersectionObserver(
    (entradas) => {
      entradas.forEach((entrada) => {
        if (!entrada.isIntersecting) return;
        entrada.target.classList.add('is-visible');
        // Una sola vez: reanimar al volver a subir marea y distrae.
        observador.unobserve(entrada.target);
      });
    },
    // El margen inferior negativo hace que el elemento entre cuando ya se ve de
    // verdad, no cuando asoma un pixel por el borde.
    { threshold: 0, rootMargin: '0px 0px -12% 0px' },
  );

  objetivos.forEach((el) => observador.observe(el));
})();
