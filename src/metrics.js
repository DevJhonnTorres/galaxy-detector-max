// Agregacion de ventas. Funciones puras, sin DOM ni red: son la parte con logica de
// verdad del panel y conviene poder probarlas sola.

// Solo los pedidos pagados son ventas. Un pedido pendiente o rechazado no entra en
// ninguna cifra: contarlo inflaria los ingresos con dinero que nunca llego.
export function onlyPaid(orders = []) {
  return orders.filter((o) => o?.status === 'paid');
}

// Las fechas se agrupan en la zona local del navegador, que es la del vendedor: un
// pedido de las 8 p.m. en Colombia pertenece a ese dia, no al siguiente en UTC.
function parts(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    dia: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    mes: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
    anio: String(d.getFullYear()),
  };
}

export function summarize(orders = []) {
  const pagados = onlyPaid(orders);
  const ingresos = pagados.reduce((acc, o) => acc + (Number(o.total) || 0), 0);
  const unidades = pagados.reduce(
    (acc, o) => acc + (o.items || []).reduce((n, it) => n + (Number(it.qty) || 0), 0),
    0,
  );

  return {
    pedidosPagados: pagados.length,
    pedidosTotales: orders.length,
    ingresos,
    unidades,
    // Sin ventas el ticket promedio no es cero: es que no existe. Devolver 0 invita a
    // leerlo como "vendemos a precio cero".
    ticketPromedio: pagados.length ? Math.round(ingresos / pagados.length) : null,
    pendientes: orders.filter((o) => o?.status === 'pending').length,
    porDespachar: pagados.filter((o) => !o.shipped_at).length,
  };
}

// Serie temporal lista para graficar. `granularidad` es 'dia' | 'mes' | 'anio'.
export function salesSeries(orders = [], granularidad = 'dia', limite = 12) {
  const acumulado = new Map();

  for (const order of onlyPaid(orders)) {
    const p = parts(order.created_at);
    if (!p) continue;
    const clave = p[granularidad];
    const previo = acumulado.get(clave) || { periodo: clave, ingresos: 0, pedidos: 0 };
    previo.ingresos += Number(order.total) || 0;
    previo.pedidos += 1;
    acumulado.set(clave, previo);
  }

  // Orden cronologico y solo los ultimos periodos: una grafica con dos años de dias
  // no se lee.
  const serie = [...acumulado.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
  return limite > 0 ? serie.slice(-limite) : serie;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function labelForPeriod(periodo, granularidad) {
  const [anio, mes, dia] = String(periodo).split('-');
  if (granularidad === 'anio') return anio;
  if (granularidad === 'mes') return `${MESES[Number(mes) - 1] ?? mes} ${anio.slice(2)}`;
  return `${dia}/${mes}`;
}

export function topProducts(orders = [], limite = 5) {
  const acumulado = new Map();

  for (const order of onlyPaid(orders)) {
    for (const item of order.items || []) {
      const previo = acumulado.get(item.name) || { name: item.name, unidades: 0, ingresos: 0 };
      previo.unidades += Number(item.qty) || 0;
      previo.ingresos += (Number(item.price) || 0) * (Number(item.qty) || 0);
      acumulado.set(item.name, previo);
    }
  }

  return [...acumulado.values()].sort((a, b) => b.ingresos - a.ingresos).slice(0, limite);
}
