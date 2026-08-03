// Hand-rolled inline SVG chart rendering. No external chart library —
// keeps the app fully offline, consistent with the rest of the toolkit.
const Charts = (() => {
  const W = 480, H = 260;
  const MARGIN = { top: 24, right: 16, bottom: 46, left: 16 };

  function renderBarChart(data, opts) {
    opts = opts || {};
    if (!data || data.length === 0) return `<div class="chart-empty">No data to display</div>`;

    const plotW = W - MARGIN.left - MARGIN.right;
    const plotH = H - MARGIN.top - MARGIN.bottom;
    const maxValue = Math.max(1, ...data.map((d) => d.value));
    const n = data.length;
    const slot = plotW / n;
    const barW = slot * 0.7;

    const bars = data.map((d, i) => {
      const barH = (d.value / maxValue) * plotH;
      const x = MARGIN.left + i * slot + (slot - barW) / 2;
      const y = MARGIN.top + (plotH - barH);
      const color = d.color || Charts.palette(i);
      const labelText = Util.truncate(d.label, n > 8 ? 8 : 14);
      return `
        <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(0, barH)}" fill="${color}" rx="3"></rect>
        <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" class="chart-value-label">${Util.formatNumber(d.value, opts.decimals || 0)}</text>
        <text x="${x + barW / 2}" y="${H - MARGIN.bottom + 16}" text-anchor="middle" class="chart-axis-label">${Util.escapeHtml(labelText)}</text>
      `;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg">
      <line x1="${MARGIN.left}" y1="${H - MARGIN.bottom}" x2="${W - MARGIN.right}" y2="${H - MARGIN.bottom}" class="chart-axis-line"></line>
      ${bars}
    </svg>`;
  }

  function renderPieChart(data, opts) {
    opts = opts || {};
    if (!data || data.length === 0) return `<div class="chart-empty">No data to display</div>`;
    const total = data.reduce((s, d) => s + d.value, 0);
    if (total <= 0) return `<div class="chart-empty">No data to display</div>`;

    const cx = 110, cy = 110, r = 90;
    const nonZero = data.filter((d) => d.value > 0);

    let svgShapes;
    if (nonZero.length === 1) {
      svgShapes = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${nonZero[0].color || Charts.palette(data.indexOf(nonZero[0]))}"></circle>`;
    } else {
      let angle = -90;
      svgShapes = data.map((d, i) => {
        if (d.value <= 0) return '';
        const sliceAngle = (d.value / total) * 360;
        const startRad = (angle * Math.PI) / 180;
        angle += sliceAngle;
        const endRad = (angle * Math.PI) / 180;
        const x1 = cx + r * Math.cos(startRad), y1 = cy + r * Math.sin(startRad);
        const x2 = cx + r * Math.cos(endRad), y2 = cy + r * Math.sin(endRad);
        const largeArc = sliceAngle > 180 ? 1 : 0;
        const color = d.color || Charts.palette(i);
        return `<path d="M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${largeArc},1 ${x2},${y2} Z" fill="${color}"></path>`;
      }).join('');
    }

    const legend = data.map((d, i) => {
      const pct = total > 0 ? Math.round((d.value / total) * 100) : 0;
      const color = d.color || Charts.palette(i);
      return `<div class="chart-legend-row">
        <span class="chart-legend-swatch" style="background:${color}"></span>
        <span class="chart-legend-label">${Util.escapeHtml(d.label)}</span>
        <span class="chart-legend-value">${Util.formatNumber(d.value, opts.decimals || 0)} (${pct}%)</span>
      </div>`;
    }).join('');

    return `<div class="pie-chart-wrap">
      <svg viewBox="0 0 220 220" class="chart-svg chart-svg-pie">${svgShapes}</svg>
      <div class="chart-legend">${legend}</div>
    </div>`;
  }

  function renderTableReport(data, opts) {
    opts = opts || {};
    if (!data || data.length === 0) return `<div class="chart-empty">No data to display</div>`;
    return `<table class="report-table">
      <thead><tr><th>${Util.escapeHtml(opts.groupLabel || 'Group')}</th><th>${Util.escapeHtml(opts.valueLabel || 'Value')}</th></tr></thead>
      <tbody>${data.map((d) => `<tr><td>${Util.escapeHtml(d.label)}</td><td>${Util.formatNumber(d.value, opts.decimals || 0)}</td></tr>`).join('')}</tbody>
    </table>`;
  }

  function renderKpiTile(label, value, opts) {
    opts = opts || {};
    const display = opts.isCurrency ? Util.formatCurrency(value, opts.currencySymbol, opts.decimals) : Util.formatNumber(value, opts.decimals || 0);
    return `<div class="kpi-tile">
      <div class="kpi-value">${Util.escapeHtml(display)}</div>
      ${label ? `<div class="kpi-label">${Util.escapeHtml(label)}</div>` : ''}
    </div>`;
  }

  function palette(i) {
    return FieldTypes.PALETTE[i % FieldTypes.PALETTE.length];
  }

  // A single ratio against a limit reads best as a meter, not a bar chart —
  // the fill carries progress (accent, or status-good once the target is
  // met/exceeded); the track is a lighter step of that same ramp.
  function renderProgressMeter(actual, target, opts) {
    opts = opts || {};
    const safeTarget = Number(target) || 0;
    const safeActual = Number(actual) || 0;
    const pct = safeTarget > 0 ? (safeActual / safeTarget) * 100 : 0;
    const displayPct = Math.min(100, Math.max(0, pct));
    const met = safeTarget > 0 && safeActual >= safeTarget;
    const fillColor = met ? '#0ca30c' : '#2a78d6';
    const trackColor = '#b7d3f6';
    const fmt = (v) => (opts.isCurrency ? Util.formatCurrency(v, opts.currencySymbol, opts.decimals) : Util.formatNumber(v, opts.decimals || 0));

    return `<div class="target-meter">
      ${opts.label ? `<div class="target-meter-label">${Util.escapeHtml(opts.label)}</div>` : ''}
      <div class="target-meter-values">
        <span class="target-meter-actual">${Util.escapeHtml(fmt(safeActual))}</span>
        <span class="target-meter-of">of ${Util.escapeHtml(fmt(safeTarget))} target</span>
      </div>
      <div class="target-meter-track" style="background:${trackColor}">
        <div class="target-meter-fill" style="width:${displayPct}%; background:${fillColor};"></div>
      </div>
      <div class="target-meter-pct">${Math.round(pct)}%${met ? ' — target met' : ''}</div>
    </div>`;
  }

  return { renderBarChart, renderPieChart, renderTableReport, renderKpiTile, renderProgressMeter, palette };
})();
