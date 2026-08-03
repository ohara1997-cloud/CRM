// Dashboard builder/view: a named collection of widgets (KPI tiles, report
// charts, data grids, sales-target meters). Each widget can hold several
// named "views" shown as tabs sharing the same card — a plain single-view
// widget is just the case where there's only one tab, which is also what
// makes a widget's tab label double as its rename control.
const Dashboards = (() => {
  async function getDashboards() {
    const dashboards = await DB.getAll('dashboards');
    return dashboards.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async function getDashboard(id) { return DB.get('dashboards', id); }

  async function createDashboard(name) {
    const dashboards = await getDashboards();
    const dashboard = { id: DB.genId('dash'), name, sortOrder: dashboards.length, createdAt: Date.now(), widgets: [] };
    await DB.put('dashboards', dashboard);
    return dashboard;
  }

  async function updateDashboard(id, changes) {
    const dashboard = await DB.get('dashboards', id);
    Object.assign(dashboard, changes);
    await DB.put('dashboards', dashboard);
    return dashboard;
  }

  async function deleteDashboard(id) {
    await DB.remove('dashboards', id);
  }

  let state = null; // { dashboard, addingWidget, addTarget }

  // Widgets store an explicit { colSpan (1-12), height (px) } once resized.
  // Older widgets only have the legacy size: 'small'|'large' enum — map that
  // to sensible starting dimensions the first time they're rendered.
  function widgetDimensions(w) {
    if (w.colSpan && w.height) return { colSpan: w.colSpan, height: w.height };
    if (w.size === 'large') return { colSpan: w.colSpan || 8, height: w.height || 360 };
    return { colSpan: w.colSpan || 3, height: w.height || 160 };
  }

  function defaultDimsForType(type) {
    return (type === 'report' || type === 'grid') ? { colSpan: 8, height: 360 } : { colSpan: 3, height: 160 };
  }

  // Migrates a pre-tabs widget (flat { type, kpi|reportId|grid|target }) into
  // the { views: [...], activeViewIndex } shape in place. Returns true if it
  // changed anything, so the caller knows whether to persist.
  async function normalizeWidget(w) {
    if (w.views) return false;
    const dims = widgetDimensions(w);
    w.colSpan = dims.colSpan;
    w.height = dims.height;

    let name = 'Widget';
    if (w.type === 'kpi') name = w.kpi.label || 'KPI';
    else if (w.type === 'target') name = w.target.label || 'Sales Target';
    else if (w.type === 'grid') {
      const table = await Schema.getTable(w.grid.tableId);
      name = table ? `${table.pluralLabel} Grid` : 'Data Grid';
    } else if (w.type === 'report') {
      const report = await Reports.getReport(w.reportId);
      name = report ? report.name : 'Report';
    }

    const view = { id: DB.genId('v'), name, type: w.type };
    if (w.type === 'kpi') view.kpi = w.kpi;
    if (w.type === 'report') view.reportId = w.reportId;
    if (w.type === 'grid') view.grid = w.grid;
    if (w.type === 'target') view.target = w.target;

    w.views = [view];
    w.activeViewIndex = 0;
    delete w.type;
    delete w.kpi;
    delete w.reportId;
    delete w.grid;
    delete w.target;
    delete w.size;
    return true;
  }

  function activeView(widget) {
    return widget.views[widget.activeViewIndex] || widget.views[0];
  }

  async function render(container, dashboardId) {
    const dashboard = await getDashboard(dashboardId);
    if (!dashboard) {
      container.innerHTML = `<div class="empty-state">This dashboard no longer exists.</div>`;
      return;
    }
    let changed = false;
    for (const w of (dashboard.widgets || [])) {
      if (await normalizeWidget(w)) changed = true;
    }
    if (changed) await updateDashboard(dashboard.id, { widgets: dashboard.widgets });

    state = { dashboard, addingWidget: null, addTarget: null };
    await renderAll(container);
  }

  async function renderAll(container) {
    const { dashboard } = state;
    container.innerHTML = `
      <div class="view-header">
        <h2 id="db-title">${Util.escapeHtml(dashboard.name)}</h2>
        <div class="view-actions">
          <button class="btn-secondary" id="db-rename">Rename</button>
          <button class="btn-secondary" id="db-delete">Delete Dashboard</button>
          <button class="btn-primary" id="db-add-widget">+ Add Widget</button>
        </div>
      </div>
      <div id="db-widget-chooser"></div>
      <div class="dashboard-grid" id="db-grid"></div>
    `;
    container.querySelector('#db-rename').addEventListener('click', onRename);
    container.querySelector('#db-delete').addEventListener('click', onDeleteDashboard);
    container.querySelector('#db-add-widget').addEventListener('click', () => {
      state.addTarget = { kind: 'widget' };
      state.addingWidget = state.addingWidget ? null : 'choose';
      renderChooser();
    });
    await renderWidgets();
  }

  function onRename() {
    const titleEl = document.getElementById('db-title');
    titleEl.outerHTML = `<input type="text" id="db-title-input" value="${Util.escapeHtml(state.dashboard.name)}">`;
    const input = document.getElementById('db-title-input');
    input.focus();
    const save = async () => {
      const name = input.value.trim() || state.dashboard.name;
      await updateDashboard(state.dashboard.id, { name });
      state.dashboard.name = name;
      input.outerHTML = `<h2 id="db-title">${Util.escapeHtml(name)}</h2>`;
      App.refreshSidebar();
    };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  }

  function onDeleteDashboard() {
    App.confirmAction(`Delete dashboard "${state.dashboard.name}"?`, async () => {
      await deleteDashboard(state.dashboard.id);
      App.refreshSidebar();
      App.navigateToFirstAvailable();
    });
  }

  // ---------------------------------------------------------------------
  // Generic multi-row filter builder — shared by KPI, Grid, and Target
  // widget config forms. `filters` is mutated in place; the caller just
  // reads it back at submit time.
  // ---------------------------------------------------------------------
  function filterListHtml(filters) {
    return `
      <div class="cfg-label">Only include records where (optional)</div>
      <div class="widget-filter-list"></div>
      <button type="button" class="btn-link widget-add-filter">+ Add filter</button>
    `;
  }

  function filterRowHtml(fields, filter) {
    const field = fields.find((f) => f.id === filter.fieldId) || fields[0];
    const ops = field ? (Reports.OPERATORS[field.type] || Reports.OPERATORS.text) : [];
    const needsValue = filter.op && !['is_true', 'is_false'].includes(filter.op);
    return `<div class="rb-filter-row">
      <select class="wf-field">${fields.map((f) => `<option value="${f.id}" ${f.id === filter.fieldId ? 'selected' : ''}>${Util.escapeHtml(f.name)}</option>`).join('')}</select>
      <select class="wf-op">${ops.map((o) => `<option value="${o.v}" ${o.v === filter.op ? 'selected' : ''}>${o.l}</option>`).join('')}</select>
      ${needsValue ? filterValueControlHtml(field, filter) : ''}
      <button type="button" class="btn-icon wf-remove">✕</button>
    </div>`;
  }

  function filterValueControlHtml(field, filter) {
    if (field.type === 'select') {
      const opts = field.config.options || [];
      return `<select class="wf-value">${opts.map((o) => `<option value="${o.id}" ${o.id === filter.value ? 'selected' : ''}>${Util.escapeHtml(o.label)}</option>`).join('')}</select>`;
    }
    if (field.type === 'date') return `<input type="date" class="wf-value" value="${filter.value || ''}">`;
    if (field.type === 'number' || field.type === 'currency') return `<input type="number" step="any" class="wf-value" value="${filter.value !== undefined && filter.value !== null ? filter.value : ''}">`;
    return `<input type="text" class="wf-value" value="${Util.escapeHtml(filter.value || '')}" placeholder="value">`;
  }

  // Mounts a filter-list block (already inserted via filterListHtml) inside
  // `wrapEl`, backed by `fields` and mutating `filters` directly.
  function wireFilterList(wrapEl, fields, filters) {
    const listEl = wrapEl.querySelector('.widget-filter-list');

    function rerender() {
      listEl.innerHTML = filters.map((f) => filterRowHtml(fields, f)).join('');
      wireRows();
    }
    function wireRows() {
      listEl.querySelectorAll('.rb-filter-row').forEach((row, i) => {
        row.querySelector('.wf-field').addEventListener('change', (e) => {
          filters[i].fieldId = e.target.value;
          const field = fields.find((f) => f.id === filters[i].fieldId);
          filters[i].op = (Reports.OPERATORS[field.type] || Reports.OPERATORS.text)[0].v;
          filters[i].value = '';
          rerender();
        });
        row.querySelector('.wf-op').addEventListener('change', (e) => { filters[i].op = e.target.value; rerender(); });
        const valEl = row.querySelector('.wf-value');
        if (valEl) valEl.addEventListener('input', (e) => { filters[i].value = e.target.value; });
        row.querySelector('.wf-remove').addEventListener('click', () => { filters.splice(i, 1); rerender(); });
      });
    }
    wrapEl.querySelector('.widget-add-filter').addEventListener('click', () => {
      if (fields.length === 0) return;
      filters.push({ fieldId: fields[0].id, op: (Reports.OPERATORS[fields[0].type] || Reports.OPERATORS.text)[0].v, value: '' });
      rerender();
    });
    rerender();
  }

  // ---------------------------------------------------------------------
  // Add-widget / add-tab chooser
  // ---------------------------------------------------------------------
  async function renderChooser() {
    const area = document.getElementById('db-widget-chooser');
    if (!state.addingWidget) { area.innerHTML = ''; return; }

    if (state.addingWidget === 'choose') {
      const isTab = state.addTarget && state.addTarget.kind === 'tab';
      const heading = isTab
        ? `<div class="cfg-label">Add a tab to "${Util.escapeHtml(state.dashboard.widgets[state.addTarget.widgetIndex].views[0].name)}" widget</div>`
        : '';
      area.innerHTML = `<div class="field-form">
        ${heading}
        <button type="button" class="btn-secondary" id="choose-report">Existing Report</button>
        <button type="button" class="btn-secondary" id="choose-kpi">KPI Tile</button>
        <button type="button" class="btn-secondary" id="choose-grid">Data Grid</button>
        <button type="button" class="btn-secondary" id="choose-target">Sales Target</button>
        <button type="button" class="btn-link" id="choose-cancel">Cancel</button>
      </div>`;
      area.querySelector('#choose-report').addEventListener('click', () => { state.addingWidget = 'report'; renderChooser(); });
      area.querySelector('#choose-kpi').addEventListener('click', () => { state.addingWidget = 'kpi'; renderChooser(); });
      area.querySelector('#choose-grid').addEventListener('click', () => { state.addingWidget = 'grid'; renderChooser(); });
      area.querySelector('#choose-target').addEventListener('click', () => { state.addingWidget = 'target'; renderChooser(); });
      area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = null; state.addTarget = null; renderChooser(); });
      return;
    }

    if (state.addingWidget === 'report') {
      const reports = await Reports.getReports();
      if (reports.length === 0) {
        area.innerHTML = `<div class="field-form"><p>No saved reports yet. Create one from the Reports section first.</p><button class="btn-link" id="choose-cancel">Back</button></div>`;
        area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = 'choose'; renderChooser(); });
        return;
      }
      area.innerHTML = `<div class="field-form">
        <select id="db-report-select">${reports.map((r) => `<option value="${r.id}">${Util.escapeHtml(r.name)}</option>`).join('')}</select>
        <div class="field-form-actions">
          <button class="btn-secondary" id="choose-cancel">Cancel</button>
          <button class="btn-primary" id="add-report-widget">Add</button>
        </div>
      </div>`;
      area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = null; state.addTarget = null; renderChooser(); });
      area.querySelector('#add-report-widget').addEventListener('click', async () => {
        const reportId = document.getElementById('db-report-select').value;
        const report = await Reports.getReport(reportId);
        await commitNewView({ id: DB.genId('v'), name: report ? report.name : 'Report', type: 'report', reportId });
      });
      return;
    }

    if (state.addingWidget === 'kpi') {
      const tables = await Schema.getTables();
      let filters = [];
      area.innerHTML = `<div class="field-form">
        <label class="cfg-row">Label<input type="text" id="kpi-label" placeholder="e.g. Open Deals"></label>
        <label class="cfg-row">Table<select id="kpi-table">${tables.map((t) => `<option value="${t.id}">${Util.escapeHtml(t.pluralLabel)}</option>`).join('')}</select></label>
        <label class="cfg-row">Measure
          <select id="kpi-agg-type">
            <option value="count">Count of records</option>
            <option value="sum">Sum of...</option>
            <option value="average">Average of...</option>
          </select>
        </label>
        <div id="kpi-agg-field-wrap"></div>
        <div class="cfg-row" id="kpi-filters-wrap">${filterListHtml(filters)}</div>
        <div class="field-form-actions">
          <button class="btn-secondary" id="choose-cancel">Cancel</button>
          <button class="btn-primary" id="add-kpi-widget">Add</button>
        </div>
      </div>`;
      const refreshFieldWrap = async () => {
        const tableId = document.getElementById('kpi-table').value;
        const aggType = document.getElementById('kpi-agg-type').value;
        const wrap = document.getElementById('kpi-agg-field-wrap');
        if (aggType === 'count') { wrap.innerHTML = ''; return; }
        const fields = (await Schema.getFields(tableId)).filter((f) => f.type === 'number' || f.type === 'currency');
        wrap.innerHTML = `<select id="kpi-agg-field">${fields.map((f) => `<option value="${f.id}" data-currency="${f.type === 'currency'}" data-symbol="${f.config.currencySymbol || '$'}" data-decimals="${f.config.decimals !== undefined ? f.config.decimals : 2}">${Util.escapeHtml(f.name)}</option>`).join('')}</select>`;
      };
      const refreshFilters = async () => {
        const tableId = document.getElementById('kpi-table').value;
        const fields = await Schema.getFields(tableId);
        wireFilterList(document.getElementById('kpi-filters-wrap'), fields, filters);
      };
      document.getElementById('kpi-table').addEventListener('change', async () => { filters = []; await refreshFieldWrap(); await refreshFilters(); });
      document.getElementById('kpi-agg-type').addEventListener('change', refreshFieldWrap);
      await refreshFieldWrap();
      await refreshFilters();
      area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = null; state.addTarget = null; renderChooser(); });
      area.querySelector('#add-kpi-widget').addEventListener('click', async () => {
        const label = document.getElementById('kpi-label').value.trim() || 'KPI';
        const tableId = document.getElementById('kpi-table').value;
        const aggType = document.getElementById('kpi-agg-type').value;
        const aggregation = { type: aggType };
        let isCurrency = false, currencySymbol = '$', decimals = 0;
        if (aggType !== 'count') {
          const fieldEl = document.getElementById('kpi-agg-field');
          aggregation.fieldId = fieldEl.value;
          isCurrency = fieldEl.selectedOptions[0].dataset.currency === 'true';
          currencySymbol = fieldEl.selectedOptions[0].dataset.symbol;
          decimals = Number(fieldEl.selectedOptions[0].dataset.decimals);
        }
        await commitNewView({
          id: DB.genId('v'), name: label, type: 'kpi',
          kpi: { tableId, aggregation, filters, label, isCurrency, currencySymbol, decimals },
        });
      });
      return;
    }

    if (state.addingWidget === 'grid') {
      const tables = await Schema.getTables();
      if (tables.length === 0) {
        area.innerHTML = `<div class="field-form"><p>No tables yet — create one first.</p><button class="btn-link" id="choose-cancel">Back</button></div>`;
        area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = 'choose'; renderChooser(); });
        return;
      }
      let filters = [];
      area.innerHTML = `<div class="field-form">
        <label class="cfg-row">Table<select id="grid-table">${tables.map((t) => `<option value="${t.id}">${Util.escapeHtml(t.pluralLabel)}</option>`).join('')}</select></label>
        <label class="cfg-row">Pivot / group by
          <select id="grid-groupby"><option value="">— none (flat list) —</option></select>
        </label>
        <label class="cfg-row">Show
          <select id="grid-max-rows">
            <option value="5">5 most recent</option>
            <option value="10" selected>10 most recent</option>
            <option value="25">25 most recent</option>
            <option value="0">All</option>
          </select>
        </label>
        <div class="field-hint">"Show" only applies to the flat list — grouped views show every matching record.</div>
        <div class="cfg-row" id="grid-filters-wrap">${filterListHtml(filters)}</div>
        <div class="field-form-actions">
          <button class="btn-secondary" id="choose-cancel">Cancel</button>
          <button class="btn-primary" id="add-grid-widget">Add</button>
        </div>
      </div>`;
      const refreshForTable = async () => {
        const tableId = document.getElementById('grid-table').value;
        const fields = await Schema.getFields(tableId);
        const groupable = fields.filter((f) => Reports.GROUPABLE_TYPES.includes(f.type) && !(f.type === 'relation' && f.config.allowMultiple));
        document.getElementById('grid-groupby').innerHTML = `<option value="">— none (flat list) —</option>` + groupable.map((f) => `<option value="${f.id}">${Util.escapeHtml(f.name)}</option>`).join('');
        wireFilterList(document.getElementById('grid-filters-wrap'), fields, filters);
      };
      document.getElementById('grid-table').addEventListener('change', async () => { filters = []; await refreshForTable(); });
      await refreshForTable();
      area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = null; state.addTarget = null; renderChooser(); });
      area.querySelector('#add-grid-widget').addEventListener('click', async () => {
        const tableId = document.getElementById('grid-table').value;
        const table = await Schema.getTable(tableId);
        const maxRows = Number(document.getElementById('grid-max-rows').value) || 0;
        const groupByFieldId = document.getElementById('grid-groupby').value || null;
        await commitNewView({
          id: DB.genId('v'), name: `${table.pluralLabel} Grid`, type: 'grid',
          grid: { tableId, maxRows, groupByFieldId, filters },
        });
      });
      return;
    }

    if (state.addingWidget === 'target') {
      const tables = await Schema.getTables();
      if (tables.length === 0) {
        area.innerHTML = `<div class="field-form"><p>No tables yet — create one first.</p><button class="btn-link" id="choose-cancel">Back</button></div>`;
        area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = 'choose'; renderChooser(); });
        return;
      }
      area.innerHTML = await targetFormHtml(tables[0].id);
      wireTargetForm(area);
    }
  }

  async function commitNewView(view) {
    if (state.addTarget && state.addTarget.kind === 'tab') {
      const widget = state.dashboard.widgets[state.addTarget.widgetIndex];
      widget.views.push(view);
      widget.activeViewIndex = widget.views.length - 1;
    } else {
      const dims = defaultDimsForType(view.type);
      state.dashboard.widgets.push({ id: DB.genId('w'), colSpan: dims.colSpan, height: dims.height, views: [view], activeViewIndex: 0 });
    }
    await updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
    state.addingWidget = null;
    state.addTarget = null;
    renderChooser();
    await renderWidgets();
  }

  async function targetFormHtml(tableId) {
    const tables = await Schema.getTables();
    const fields = await Schema.getFields(tableId);
    const valueFields = fields.filter((f) => f.type === 'number' || f.type === 'currency');
    const dateFields = fields.filter((f) => f.type === 'date');
    const today = new Date();
    const yearStart = `${today.getFullYear()}-01-01`;
    const yearEnd = `${today.getFullYear()}-12-31`;

    return `<div class="field-form">
      <label class="cfg-row">Label<input type="text" id="target-label" placeholder="e.g. 2026 Sales Target"></label>
      <label class="cfg-row">Table<select id="target-table">${tables.map((t) => `<option value="${t.id}" ${t.id === tableId ? 'selected' : ''}>${Util.escapeHtml(t.pluralLabel)}</option>`).join('')}</select></label>
      <label class="cfg-row">Amount field to total up
        <select id="target-value-field">${valueFields.map((f) => `<option value="${f.id}" data-currency="${f.type === 'currency'}" data-symbol="${f.config.currencySymbol || '$'}" data-decimals="${f.config.decimals !== undefined ? f.config.decimals : 0}">${Util.escapeHtml(f.name)}</option>`).join('')}</select>
      </label>
      <label class="cfg-row">Date field to filter by
        <select id="target-date-field">${dateFields.map((f) => `<option value="${f.id}">${Util.escapeHtml(f.name)}</option>`).join('')}</select>
      </label>
      <div class="cfg-row cfg-row-inline">
        <label>From <input type="date" id="target-period-start" value="${yearStart}"></label>
        <label>To <input type="date" id="target-period-end" value="${yearEnd}"></label>
      </div>
      <div class="cfg-row" id="target-filters-wrap"></div>
      <label class="cfg-row">Target amount<input type="number" step="any" id="target-amount" placeholder="e.g. 500000"></label>
      <div class="field-form-actions">
        <button class="btn-secondary" id="choose-cancel">Cancel</button>
        <button class="btn-primary" id="add-target-widget">Add</button>
      </div>
    </div>`;
  }

  function wireTargetForm(area) {
    const tableSelect = document.getElementById('target-table');
    const valueFieldSelect = document.getElementById('target-value-field');
    let filters = [];

    const refreshFilters = async () => {
      const fields = await Schema.getFields(tableSelect.value);
      document.getElementById('target-filters-wrap').innerHTML = filterListHtml(filters);
      wireFilterList(document.getElementById('target-filters-wrap'), fields, filters);
    };
    refreshFilters();

    tableSelect.addEventListener('change', async () => {
      const tableId = tableSelect.value;
      const fields = await Schema.getFields(tableId);
      const valueFields = fields.filter((f) => f.type === 'number' || f.type === 'currency');
      const dateFields = fields.filter((f) => f.type === 'date');
      document.getElementById('target-value-field').innerHTML = valueFields.map((f) => `<option value="${f.id}" data-currency="${f.type === 'currency'}" data-symbol="${f.config.currencySymbol || '$'}" data-decimals="${f.config.decimals !== undefined ? f.config.decimals : 0}">${Util.escapeHtml(f.name)}</option>`).join('');
      document.getElementById('target-date-field').innerHTML = dateFields.map((f) => `<option value="${f.id}">${Util.escapeHtml(f.name)}</option>`).join('');
      filters = [];
      await refreshFilters();
    });

    area.querySelector('#choose-cancel').addEventListener('click', () => { state.addingWidget = null; state.addTarget = null; renderChooser(); });
    area.querySelector('#add-target-widget').addEventListener('click', async () => {
      const label = document.getElementById('target-label').value.trim() || 'Sales Target';
      const tableId = tableSelect.value;
      const valueFieldId = valueFieldSelect.value;
      const dateFieldId = document.getElementById('target-date-field').value;
      const periodStart = document.getElementById('target-period-start').value || null;
      const periodEnd = document.getElementById('target-period-end').value || null;
      const targetAmount = Number(document.getElementById('target-amount').value) || 0;

      if (!valueFieldId) { App.showToast('This table needs a number or currency field to total up.'); return; }
      if (!dateFieldId) { App.showToast('This table needs a date field to filter by period.'); return; }

      const opt = valueFieldSelect.selectedOptions[0];
      const target = {
        label, tableId, valueFieldId, dateFieldId, periodStart, periodEnd, filters, targetAmount,
        isCurrency: opt.dataset.currency === 'true',
        currencySymbol: opt.dataset.symbol,
        decimals: Number(opt.dataset.decimals),
      };
      await commitNewView({ id: DB.genId('v'), name: label, type: 'target', target });
    });
  }

  // ---------------------------------------------------------------------
  // Widget grid rendering (cards, tabs, resize, move/remove)
  // ---------------------------------------------------------------------
  async function renderWidgets() {
    const grid = document.getElementById('db-grid');
    const { dashboard } = state;
    if (!dashboard.widgets || dashboard.widgets.length === 0) {
      grid.innerHTML = `<div class="empty-state">No widgets yet. Click "+ Add Widget" to build your first chart or KPI.</div>`;
      return;
    }
    grid.innerHTML = dashboard.widgets.map((w, i) => {
      const { colSpan, height } = widgetDimensions(w);
      const activeIdx = w.activeViewIndex || 0;
      const tabsHtml = w.views.map((v, vi) => `
        <span class="widget-tab ${vi === activeIdx ? 'active' : ''}" data-view-index="${vi}">
          <span class="widget-tab-label" data-view-index="${vi}">${Util.escapeHtml(v.name)}</span>
          ${w.views.length > 1 ? `<button type="button" class="widget-tab-remove" data-view-index="${vi}" title="Remove tab">✕</button>` : ''}
        </span>
      `).join('');
      return `
      <div class="dashboard-widget" data-i="${i}" style="grid-column: span ${colSpan}; height: ${height}px;">
        <div class="widget-header">
          <div class="widget-tabs" id="widget-tabs-${i}">
            ${tabsHtml}
            <button type="button" class="widget-tab-add" title="Add a tab">+</button>
          </div>
          <div class="widget-toolbar">
            <button class="btn-icon widget-up" ${i === 0 ? 'disabled' : ''} title="Move left">←</button>
            <button class="btn-icon widget-down" ${i === dashboard.widgets.length - 1 ? 'disabled' : ''} title="Move right">→</button>
            <button class="btn-icon widget-remove" title="Remove widget">✕</button>
          </div>
        </div>
        <div class="widget-content" id="widget-content-${i}"></div>
        <div class="widget-resize-handle" title="Drag to resize"></div>
      </div>
    `;
    }).join('');

    grid.querySelectorAll('.widget-up').forEach((btn, idx) => btn.addEventListener('click', () => moveWidget(idx, -1)));
    grid.querySelectorAll('.widget-down').forEach((btn, idx) => btn.addEventListener('click', () => moveWidget(idx, 1)));
    grid.querySelectorAll('.widget-remove').forEach((btn, idx) => btn.addEventListener('click', () => removeWidget(idx)));
    grid.querySelectorAll('.dashboard-widget').forEach((widgetEl, idx) => {
      wireResize(widgetEl, idx);
      wireTabs(widgetEl, idx);
    });

    for (let i = 0; i < dashboard.widgets.length; i++) {
      await renderWidgetContent(dashboard.widgets[i], i);
    }
  }

  function wireTabs(widgetEl, index) {
    const widget = state.dashboard.widgets[index];

    widgetEl.querySelectorAll('.widget-tab-label').forEach((label) => {
      const vi = Number(label.dataset.viewIndex);
      label.addEventListener('click', async () => {
        if (widget.activeViewIndex === vi) return;
        widget.activeViewIndex = vi;
        await updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
        await renderWidgets();
      });
      label.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startRenameTab(widgetEl, widget, vi);
      });
    });

    widgetEl.querySelectorAll('.widget-tab-remove').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const vi = Number(btn.dataset.viewIndex);
        widget.views.splice(vi, 1);
        if (widget.activeViewIndex >= widget.views.length) widget.activeViewIndex = widget.views.length - 1;
        await updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
        await renderWidgets();
      });
    });

    const addBtn = widgetEl.querySelector('.widget-tab-add');
    addBtn.addEventListener('click', () => {
      state.addTarget = { kind: 'tab', widgetIndex: index };
      state.addingWidget = 'choose';
      renderChooser();
      document.getElementById('db-widget-chooser').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  function startRenameTab(widgetEl, widget, viewIndex) {
    const view = widget.views[viewIndex];
    const labelEl = widgetEl.querySelector(`.widget-tab-label[data-view-index="${viewIndex}"]`);
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'widget-tab-rename-input';
    input.value = view.name;
    labelEl.replaceWith(input);
    input.focus();
    input.select();
    let saved = false;
    const save = async () => {
      if (saved) return;
      saved = true;
      view.name = input.value.trim() || view.name;
      await updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
      await renderWidgets();
    };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  }

  function wireResize(widgetEl, index) {
    const handle = widgetEl.querySelector('.widget-resize-handle');
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const gridEl = document.getElementById('db-grid');
      const gridRect = gridEl.getBoundingClientRect();
      const colUnit = (gridRect.width + 16) / 12; // 16px = grid gap
      const startX = e.clientX;
      const startY = e.clientY;
      const startColSpan = widgetDimensions(state.dashboard.widgets[index]).colSpan;
      const startHeight = widgetEl.getBoundingClientRect().height;
      let finalColSpan = startColSpan;
      let finalHeight = startHeight;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        finalColSpan = Math.min(12, Math.max(2, Math.round(startColSpan + dx / colUnit)));
        finalHeight = Math.max(120, Math.round(startHeight + dy));
        widgetEl.style.gridColumn = `span ${finalColSpan}`;
        widgetEl.style.height = `${finalHeight}px`;
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        const widget = state.dashboard.widgets[index];
        widget.colSpan = finalColSpan;
        widget.height = finalHeight;
        updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  async function renderWidgetContent(widget, i) {
    const el = document.getElementById(`widget-content-${i}`);
    if (!el) return;
    const view = activeView(widget);
    if (view.type === 'kpi') {
      const table = await Schema.getTable(view.kpi.tableId);
      if (!table) { el.innerHTML = `<div class="chart-empty">Table no longer exists.</div>`; return; }
      const result = await Reports.runReport({ tableId: view.kpi.tableId, aggregation: view.kpi.aggregation, filters: view.kpi.filters || [], groupByFieldId: null });
      el.innerHTML = Charts.renderKpiTile('', result.total, { isCurrency: view.kpi.isCurrency, currencySymbol: view.kpi.currencySymbol, decimals: view.kpi.decimals });
    } else if (view.type === 'report') {
      const report = await Reports.getReport(view.reportId);
      if (!report) { el.innerHTML = `<div class="chart-empty">This report was deleted.</div>`; return; }
      const result = await Reports.runReport(report);
      el.innerHTML = Reports.renderReportResult(report, result, { hideLabel: true });
    } else if (view.type === 'grid') {
      await renderGridWidget(el, view);
    } else if (view.type === 'target') {
      await renderTargetWidget(el, view);
    }
  }

  const widgetSortState = {}; // view.id -> { fieldId, direction } — click-to-sort state per view/tab

  async function renderGridWidget(el, view) {
    const table = await Schema.getTable(view.grid.tableId);
    if (!table) { el.innerHTML = `<div class="chart-empty">Table no longer exists.</div>`; return; }
    const fields = await Schema.getFields(table.id);
    let records = await Records.getRecordsForTable(table.id);

    const filters = view.grid.filters || [];
    records = records.filter((r) => filters.every((f) => Reports.matchesFilter(r.values[f.fieldId], f)));

    const actionsHtml = `<div class="widget-grid-actions"><button type="button" class="btn-link widget-grid-viewall" data-table-id="${table.id}">View all</button></div>`;

    if (fields.length === 0) {
      el.innerHTML = `${actionsHtml}<div class="empty-state">No fields on this table yet.</div>`;
      el.querySelector('.widget-grid-viewall').addEventListener('click', () => App.navigate('table', { tableId: table.id }));
      return;
    }
    if (records.length === 0) {
      el.innerHTML = `${actionsHtml}<div class="empty-state">No records match.</div>`;
      el.querySelector('.widget-grid-viewall').addEventListener('click', () => App.navigate('table', { tableId: table.id }));
      return;
    }

    const sort = widgetSortState[view.id];
    const sortField = sort ? fields.find((f) => f.id === sort.fieldId) : null;
    const groupField = view.grid.groupByFieldId ? fields.find((f) => f.id === view.grid.groupByFieldId) : null;

    async function sortOrDefault(recs) {
      return sortField ? Grid.sortRecords(recs, sortField, sort.direction) : recs.slice().sort((a, b) => b.createdAt - a.createdAt);
    }

    if (groupField) {
      const groups = await Reports.groupRecords(records, groupField);
      for (const g of groups) g.records = await sortOrDefault(g.records);
      el.innerHTML = `${actionsHtml}<div class="widget-grid-wrap">${groups.map((g) => `
        <div class="grid-pivot-group">
          <div class="grid-pivot-group-header">${Util.escapeHtml(g.label)} <span class="grid-pivot-group-count">${g.records.length}</span></div>
          <table class="data-grid data-grid-compact">
            <thead><tr>${fields.map((f) => sortableHeaderHtml(f, sort)).join('')}</tr></thead>
            <tbody>${g.records.map((r) => gridRowHtml(r, fields)).join('')}</tbody>
          </table>
        </div>
      `).join('')}</div>`;
    } else {
      let flatRecords = await sortOrDefault(records);
      const total = flatRecords.length;
      const maxRows = view.grid.maxRows || 0;
      if (maxRows > 0) flatRecords = flatRecords.slice(0, maxRows);
      el.innerHTML = `${actionsHtml}
        <div class="widget-grid-wrap">
          <table class="data-grid data-grid-compact">
            <thead><tr>${fields.map((f) => sortableHeaderHtml(f, sort)).join('')}</tr></thead>
            <tbody>${flatRecords.map((r) => gridRowHtml(r, fields)).join('')}</tbody>
          </table>
        </div>
        ${maxRows > 0 && total > maxRows ? `<div class="widget-grid-caption">Showing ${flatRecords.length} of ${total}</div>` : ''}
      `;
    }

    el.querySelectorAll('.col-sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const fieldId = th.dataset.fieldId;
        const current = widgetSortState[view.id];
        if (current && current.fieldId === fieldId) current.direction = current.direction === 'asc' ? 'desc' : 'asc';
        else widgetSortState[view.id] = { fieldId, direction: 'asc' };
        renderGridWidget(el, view);
      });
    });
    el.querySelectorAll('.widget-grid-row').forEach((row) => {
      row.addEventListener('click', () => RecordDetail.open(table.id, row.dataset.recordId, () => renderWidgets()));
    });
    for (const cell of el.querySelectorAll('td[data-type="relation"]')) {
      const field = fields.find((f) => f.id === cell.dataset.fieldId);
      const recordId = cell.closest('tr').dataset.recordId;
      const record = records.find((r) => r.id === recordId);
      if (!field || !record) continue;
      const resolved = await Records.resolveRelation(field, record.values[field.id]);
      cell.innerHTML = Grid.relationChipsHtml(field, resolved);
    }
    el.querySelector('.widget-grid-viewall').addEventListener('click', () => App.navigate('table', { tableId: table.id }));
  }

  function sortableHeaderHtml(f, sort) {
    const isActive = sort && sort.fieldId === f.id;
    const arrow = isActive ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : '';
    return `<th class="col-sortable" data-field-id="${f.id}">${Util.escapeHtml(f.name)}${arrow}</th>`;
  }

  function gridRowHtml(r, fields) {
    return `<tr class="widget-grid-row" data-record-id="${r.id}">
      ${fields.map((f) => `<td data-field-id="${f.id}" data-type="${f.type}">${f.type === 'relation' ? '<span class="relation-cell-loading"></span>' : Grid.cellViewHtml(f, r.values[f.id])}</td>`).join('')}
    </tr>`;
  }

  async function computeTargetActual(t) {
    const records = await Records.getRecordsForTable(t.tableId);
    const filters = t.filters || (t.filter ? [t.filter] : []); // back-compat with the old single-filter shape
    const matching = records.filter((r) => {
      const dateVal = r.values[t.dateFieldId];
      if (!dateVal) return false;
      if (t.periodStart && dateVal < t.periodStart) return false;
      if (t.periodEnd && dateVal > t.periodEnd) return false;
      return filters.every((f) => Reports.matchesFilter(r.values[f.fieldId], f));
    });
    return matching.reduce((sum, r) => sum + (Number(r.values[t.valueFieldId]) || 0), 0);
  }

  async function renderTargetWidget(el, view) {
    const t = view.target;
    const table = await Schema.getTable(t.tableId);
    if (!table) { el.innerHTML = `<div class="chart-empty">Table no longer exists.</div>`; return; }
    const actual = await computeTargetActual(t);
    el.innerHTML = Charts.renderProgressMeter(actual, t.targetAmount, {
      isCurrency: t.isCurrency, currencySymbol: t.currencySymbol, decimals: t.decimals,
    });
  }

  async function moveWidget(i, dir) {
    const widgets = state.dashboard.widgets;
    const j = i + dir;
    if (j < 0 || j >= widgets.length) return;
    [widgets[i], widgets[j]] = [widgets[j], widgets[i]];
    await updateDashboard(state.dashboard.id, { widgets });
    await renderWidgets();
  }

  async function removeWidget(i) {
    state.dashboard.widgets.splice(i, 1);
    await updateDashboard(state.dashboard.id, { widgets: state.dashboard.widgets });
    await renderWidgets();
  }

  return { getDashboards, getDashboard, createDashboard, updateDashboard, deleteDashboard, render };
})();
