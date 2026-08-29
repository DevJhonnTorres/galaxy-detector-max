import { supabase } from './supabase-client.js';

// El panel vive entero en /admin/, asi que no hay redirecciones entre paginas: el
// propio panel decide si pinta el ingreso o el contenido. Esto queda como utilidad
// para saber si hay sesion.
export async function getAdminSession() {
  const { data } = await supabase.auth.getSession();
  return data?.session ?? null;
}

export async function signOut() {
  await supabase.auth.signOut();
}
