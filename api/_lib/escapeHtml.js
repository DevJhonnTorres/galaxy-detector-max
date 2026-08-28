// Copia server-side de src/escapeHtml.js: api/ (funciones de Vercel) y src/ (ESM del
// navegador) son grafos de modulos separados y no se importan entre si.
export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
