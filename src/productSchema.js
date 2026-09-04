import { supabase } from './supabase-client.js';

// Sincroniza el precio de los datos estructurados con el de la base.
//
// El JSON-LD estatico lleva un precio escrito a mano porque Google exige `price` en
// un Offer, y sin el la ficha de producto no es valida. Pero un precio escrito a mano
// se desfasa en cuanto se cambia en el panel, y anunciar en Google un precio distinto
// al real es lo que hace que Google retire la ficha.
//
// El valor estatico sigue siendo el que ven los rastreadores que no ejecutan JS; este
// script solo lo corrige cuando difiere.
export function findProductSchema(doc = document) {
  const bloques = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  for (const bloque of bloques) {
    try {
      const datos = JSON.parse(bloque.textContent);
      if (datos['@type'] === 'Product' && datos.offers) return { bloque, datos };
    } catch {
      // Un bloque con JSON invalido no debe impedir revisar los demas.
    }
  }
  return null;
}

export function syncPrice(entrada, precio) {
  if (!entrada || !Number.isFinite(precio) || precio <= 0) return false;
  const { bloque, datos } = entrada;
  const nuevo = String(Math.round(precio));
  if (datos.offers.price === nuevo) return false;

  datos.offers.price = nuevo;
  bloque.textContent = JSON.stringify(datos, null, 2);
  return true;
}

export async function mountProductSchema() {
  const entrada = findProductSchema();
  if (!entrada) return;

  const { data, error } = await supabase
    .from('products')
    .select('price')
    .eq('active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error || !data) return;
  syncPrice(entrada, Number(data.price));
}
