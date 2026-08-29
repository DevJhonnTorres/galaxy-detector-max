import { createClient } from '@supabase/supabase-js';

let client = null;

// Usa la service_role key: SALTA las politicas RLS por diseño. Solo puede vivir en
// las funciones serverless, jamas en codigo que llegue al navegador.
export function getSupabaseAdmin() {
  if (client) return client;

  const url = process.env.SUPABASE_URL;
  if (!url) {
    throw new Error('SUPABASE_URL no esta configurado en las variables de entorno');
  }
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY no esta configurado en las variables de entorno');
  }

  client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

// Describe la clave cargada sin revelarla: prefijo (que no aporta entropia) y
// longitud bastan para distinguir una clave equivocada de una cortada o con
// espacios, que es lo que "Invalid API key" no permite diferenciar.
export function describeServiceRoleKey() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return 'sin configurar';

  const limpia = key.trim();
  const tipo = limpia.startsWith('sb_secret_') ? 'secreta (sb_secret_)'
    : limpia.startsWith('sb_publishable_') ? 'PUBLICABLE (sb_publishable_) — no sirve para escribir'
    : limpia.startsWith('eyJ') ? 'JWT heredada (eyJ...)'
    : `desconocida, empieza por "${limpia.slice(0, 6)}"`;

  const espacios = key !== limpia ? ' CON ESPACIOS O SALTOS DE LINEA' : '';
  return `${tipo}, ${limpia.length} caracteres${espacios}`;
}
