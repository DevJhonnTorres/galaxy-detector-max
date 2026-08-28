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
