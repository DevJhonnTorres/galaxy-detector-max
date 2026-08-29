import { escapeHtml } from './escapeHtml.js';
import { summarize, salesSeries, labelForPeriod, topProducts } from './metrics.js';

export function formatCop(value) {
  return `$${(Number(value) || 0).toLocaleString('es-CO')}`;
}

export function renderStats(orders) {
  const s = summarize(orders);
  const tarjetas = [
    { etiqueta: 'Ingresos', valor: formatCop(s.ingresos), pie: `${s.pedidosPagados} pedidos pagados`, destacada: true },
    { etiqueta: 'Unidades vendidas', valor: String(s.unidades), pie: 'productos despachables' },
    { etiqueta: 'Ticket promedio', valor: s.ticketPromedio === null ? '—' : formatCop(s.ticketPromedio), pie: 'por pedido pagado' },
    { etiqueta: 'Por despachar', valor: String(s.porDespachar), pie: 'pagados sin guia', alerta: s.porDespachar > 0 },
  ];

  return tarjetas.map((t) => `
    <div class="stat-card${t.destacada ? ' destacada' : ''}${t.alerta ? ' alerta' : ''}">
      <span class="stat-label">${escapeHtml(t.etiqueta)}</span>
      <strong class="stat-value">${escapeHtml(t.valor)}</strong>
      <span class="stat-foot">${escapeHtml(t.pie)}</span>
    </div>
  `).join('');
}

// Grafica de barras en SVG: sin dependencias externas, sin bundler y sin scripts de
// terceros que pedir permiso para cargar.
export function renderChart(orders, granularidad = 'dia') {
  const serie = salesSeries(orders, granularidad, granularidad === 'dia' ? 14 : 12);

  if (!serie.length) {
    return '<p class="chart-empty">Todavia no hay ventas que graficar.</p>';
  }

  const maximo = Math.max(...serie.map((p) => p.ingresos));
  // Con pocos periodos, repartir el ancho completo produce una barra gigantesca que
  // no comunica nada. Se fija un ancho maximo y la serie se centra.
  const ANCHO = Math.min(100 / serie.length, 12);
  const inicio = (100 - ANCHO * serie.length) / 2;

  const barras = serie.map((p, i) => {
    // Un periodo con ventas siempre se ve, aunque sea minusculo frente al maximo.
    const alto = maximo > 0 ? Math.max((p.ingresos / maximo) * 88, 1.5) : 0;
    const x = inicio + i * ANCHO;
    return `
      <g class="bar-group">
        <rect class="bar-hit" x="${x}" y="0" width="${ANCHO}" height="100"></rect>
        <rect class="bar" x="${x + ANCHO * 0.18}" y="${100 - alto}"
              width="${ANCHO * 0.64}" height="${alto}" rx="0.6"></rect>
        <title>${escapeHtml(labelForPeriod(p.periodo, granularidad))}: ${formatCop(p.ingresos)} · ${p.pedidos} pedido${p.pedidos === 1 ? '' : 's'}</title>
      </g>
    `;
  }).join('');

  const etiquetas = serie.map((p) =>
    `<span>${escapeHtml(labelForPeriod(p.periodo, granularidad))}</span>`).join('');
  const anchoEtiquetas = ANCHO * serie.length;

  return `
    <div class="chart-max">Maximo del periodo: <strong>${formatCop(maximo)}</strong></div>
    <svg class="chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
         aria-label="Ingresos por ${granularidad}">
      ${barras}
    </svg>
    <div class="chart-labels" style="grid-template-columns:repeat(${serie.length},1fr);width:${anchoEtiquetas}%;margin-left:${inicio}%;">${etiquetas}</div>
  `;
}

export function renderTopProducts(orders) {
  const top = topProducts(orders);
  if (!top.length) return '<p class="chart-empty">Sin ventas todavia.</p>';

  const maximo = Math.max(...top.map((p) => p.ingresos));
  return top.map((p) => `
    <div class="top-row">
      <div class="top-head">
        <span>${escapeHtml(p.name)}</span>
        <strong>${formatCop(p.ingresos)}</strong>
      </div>
      <div class="top-bar"><span style="width:${maximo ? (p.ingresos / maximo) * 100 : 0}%"></span></div>
      <span class="top-foot">${p.unidades} unidad${p.unidades === 1 ? '' : 'es'}</span>
    </div>
  `).join('');
}

export function mountMetrics(orders, { statsEl, chartEl, topEl, granularitySelect }) {
  statsEl.innerHTML = renderStats(orders);
  topEl.innerHTML = renderTopProducts(orders);

  const pintarGrafica = () => {
    chartEl.innerHTML = renderChart(orders, granularitySelect.value);
  };
  granularitySelect.addEventListener('change', pintarGrafica);
  pintarGrafica();
}
