// Este script se carga en todas las paginas, pero el formulario solo existe en
// contacto.html: sin esta guarda, el resto del sitio revienta con un error de JS.
const form = document.getElementById('contactForm');
const msg = document.getElementById('formMsg');

if (form && msg) {
  form.addEventListener('submit', function(e){
    e.preventDefault();
    const nombre = document.getElementById('f-nombre').value.trim();
    const telefono = document.getElementById('f-telefono').value.trim();
    const correo = document.getElementById('f-correo').value.trim();
    const mensaje = document.getElementById('f-mensaje').value.trim();

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo);

    if(!nombre || !telefono || !correo || !emailOk){
      msg.textContent = 'Por favor completa nombre, teléfono y un correo válido antes de enviar.';
      msg.classList.add('show');
      msg.style.color = '#e4453f';
      return;
    }

    let text = 'Hola, quiero información sobre el Galaxy Detector Max.%0A';
    text += 'Nombre: ' + encodeURIComponent(nombre) + '%0A';
    text += 'Teléfono: ' + encodeURIComponent(telefono) + '%0A';
    text += 'Correo: ' + encodeURIComponent(correo);
    if(mensaje){ text += '%0AMensaje: ' + encodeURIComponent(mensaje); }

    msg.textContent = 'Abriendo WhatsApp con tu solicitud...';
    msg.classList.add('show');
    msg.style.color = '#35c7f0';

    window.open('https://wa.me/573178630954?text=' + text, '_blank');
    form.reset();
  });
}
