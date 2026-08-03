// Report definitions CRUD, execution engine, and the report builder screen.
const Reports = (() => {
  const GROUPABLE_TYPES = ['select', 'checkbox', 'date', 'text', 'relation'];
  const NUMERIC_TYPES = ['number', 'currency'];

  const OPERATORS = {
    text: [{ v: 'contains', l: 'contains' }, { v: 'equals', l: 'equals' }, { v: 'not_equals', l: 'does not equal' }],
    number: [{ v: 'equals', l: '=' }, { v: 'gt', l: '>' }, { v: 'lt', l: '<' }, { v: 'not_equals', l: '≠' }],
    currency: [{ v: 'equals', l: '=' }, { v: 'gt', l: '>' }, { v: 'lt', l: '<' }, { v: 'not_equals', l: '≠' }],
    date: [{ v: 'equals', l: 'on' }, { v: 'gt', l: 'after' }, { v: 'lt', l: 'before' }],
    select: [{ v: 'equals', l: 'is' }, { v: 'not_equals', l: 'is not' }],
    checkbox: [{ v: 'is_true', l: 'is checked' }, { v: 'is_false', l: 'is unchecked' }],
    relation: [{ v: 'equals', l: 'is' }, { v: 'not_equals', l: 'is not' }],
    longtext: [{ v: 'contains', l: 'contains' }],
  };

  async function getReports() {
    const reports = await DB.getAll('reports');
    return reports.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async function getReport(id) { return DB.get('reports', id); }

  async function createReport(def) {
    const reports = await getReports();
    const report = Object.assign({
      id: DB.genId('rpt'),
      sortOrder: reports.length,
      createdAt: Date.now(),
      chartType: 'bar',
      filters: [],
    }, def);
    await DB.put('reports', report);
    return report;
  }

  async function updateReport(id, changes) {
    const report = await DB.get('reports', id);
    if (!report) throw new Error('Report not found');
    Object.assign(report, changes);
    await DB.put('reports', report);
    return report;
  }

  async function deleteReport(id) {
    await DB.remove('reports', id);
  }

  function matchesFilter(rawValue, filter) {
    switch (filter.op) {
      case 'equals': return rawValue === filter.value;
      case 'not_equals': return rawValue !== filter.value;
      case 'in': return Array.isArray(filter.value) && filter.value.includes(rawValue);
      case 'not_in': return !(Array.isArray(filter.value) && filter.value.includes(rawValue));
      case 'contains': return String(rawValue || '').toLowerCase().includes(String(filter.value || '').toLowerCase());
      case 'gt': return Number(rawValue) > Number(filter.value);
      case 'lt': return Number(rawValue) < Number(filter.value);
      case 'is_true': return !!rawValue;
      case 'is_false': return !rawValue;
      default: return true;
    }
  }

  // Groups records by a field's value — the shared "pivot" primitive used by
  // both report aggregation and the grid widget's raw grouped view. Returns
  // [{ key, label, color, records }], sorted alphabetically by label so it's
  // predictable regardless of what the caller does with the groups.
  async function groupRecords(records, groupField) {
    const buckets = new Map(); // key -> records[]
    for (const r of records) {
      const raw = groupField ? r.values[groupField.id] : undefined;
      const key = groupField && groupField.type === 'checkbox'
        ? (raw ? 'yes' : 'no')
        : (Array.isArray(raw) ? (raw.length ? raw.join(',') : '__blank__') : (raw === undefined || raw === null || raw === '' ? '__blank__' : raw));
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(r);
    }

    const groups = [];
    for (const [key, groupMembers] of buckets.entries()) {
      const label = await labelForGroupKey(groupField, key);
      const color = groupField && groupField.type === 'select' && key !== '__blank__'
        ? (groupField.config.options.find((o) => o.id === key) || {}).color
        : undefined;
      groups.push({ key, label, color, records: groupMembers });
    }
    groups.sort((a, b) => a.label.localeCompare(b.label));
    return groups;
  }

  // Executes a report definition against live data. Returns { groups, hasData }
  // where groups is [{ key, label, value, color }] ready for Charts.* / KPI use.
  async function runReport(reportDef) {
    const fields = await Schema.getFields(reportDef.tableId);
    const fieldsById = Object.fromEntries(fields.map((f) => [f.id, f]));
    let records = await Records.getRecordsForTable(reportDef.tableId);

    (reportDef.filters || []).forEach((filter) => {
      records = records.filter((r) => matchesFilter(r.values[filter.fieldId], filter));
    });

    if (!reportDef.groupByFieldId) {
      const value = await aggregate(records, reportDef.aggregation, fieldsById);
      return { groups: [], total: value, records };
    }

    const groupField = fieldsById[reportDef.groupByFieldId];
    const rawGroups = await groupRecords(records, groupField);
    const groups = [];
    for (const g of rawGroups) {
      const value = await aggregate(g.records, reportDef.aggregation, fieldsById);
      groups.push({ key: g.key, label: g.label, value, color: g.color });
    }
    groups.sort((a, b) => b.value - a.value);

    return { groups, total: groups.reduce((s, g) => s + g.value, 0), records };
  }

  async function labelForGroupKey(groupField, key) {
    if (key === '__blank__') return '(blank)';
    if (!groupField) return String(key);
    if (groupField.type === 'checkbox') return key === 'yes' ? 'Yes' : 'No';
    if (groupField.type === 'select') {
      const opt = groupField.config.options.find((o) => o.id === key);
      return opt ? opt.label : '(removed option)';
    }
    if (groupField.type === 'date') return Util.formatDate(key);
    if (groupField.type === 'relation') {
      const targetTable = await Schema.getTable(groupField.config.relatedTableId);
      if (!targetTable) return '(deleted table)';
      const rec = await DB.get('records', key);
      return rec ? Records.getRecordLabel(targetTable.id, rec) : '(deleted record)';
    }
    return String(key);
  }

  async function aggregate(records, aggregation, fieldsById) {
    if (!aggregation || aggregation.type === 'count') return records.length;
    const field = fieldsById[aggregation.fieldId];
    if (!field) return 0;
    const nums = records.map((r) => Number(r.values[aggregation.fieldId]) || 0);
    if (aggregation.type === 'sum') return nums.reduce((s, v) => s + v, 0);
    if (aggregation.type === 'average') return nums.length ? nums.reduce((s, v) => s + v, 0) / nums.length : 0;
    return 0;
  }

  // --- Report builder screen ---
  let state = null;

  async function render(container, reportId) {
    const tables = await Schema.getTables();
    let report = reportId ? await getReport(reportId) : null;
    if (reportId && !report) {
      container.innerHTML = `<div class="empty-state">This report no longer exists.</div>`;
      return;
    }
    if (!report) {
      report = { tableId: tables[0] ? tables[0].id : null, chartType: 'bar', groupByFieldId: null, aggregation: { type: 'count' }, filters: [], name: 'New Report' };
    }
    state = { isNew: !reportId, report: JSON.parse(JSON.stringify(report)), tables, fields: [] };
    if (state.report.tableId) state.fields = await Schema.getFields(state.report.tableId);
    await renderAll(container);
  }

  async function renderAll(container) {
    const { report, tables, isNew } = state;
    container.innerHTML = `
      <div class="view-header">
        <h2>${isNew ? 'New Report' : 'Edit Report'}</h2>
      </div>
      <div class="report-builder">
        <div class="report-form">
          <label class="cfg-row">Report name
            <input type="text" id="rb-name" value="${Util.escapeHtml(report.name || '')}">
          </label>
          <label class="cfg-row">Table
            <select id="rb-table">${tables.map((t) => `<option value="${t.id}" ${t.id === report.tableId ? 'selected' : ''}>${Util.escapeHtml(t.pluralLabel)}</option>`).join('')}</select>
          </label>
          <label class="cfg-row">Chart type
            <select id="rb-chart-type">
              <option value="bar" ${report.chartType === 'bar' ? 'selected' : ''}>Bar chart</option>
              <option value="pie" ${report.chartType === 'pie' ? 'selected' : ''}>Pie chart</option>
              <option value="table" ${report.chartType === 'table' ? 'selected' : ''}>Summary table</option>
            </select>
          </label>
          <label class="cfg-row">Group by
            <select id="rb-groupby"><option value="">— none —</option></select>
          </label>
          <label class="cfg-row">Measure
            <select id="rb-agg-type">
              <option value="count">Count of records</option>
              <option value="sum">Sum of...</option>
              <option value="average">Average of...</option>
            </select>
          </label>
          <div id="rb-agg-field-wrap"></div>
          <div class="cfg-row">
            <div class="cfg-label">Filters</div>
            <div id="rb-filters"></div>
            <button type="button" class="btn-link" id="rb-add-filter">+ Add filter</button>
          </div>
          <div class="field-form-actions">
            ${!isNew ? '<button class="btn-secondary" id="rb-delete">Delete Report</button>' : ''}
            <button class="btn-primary" id="rb-save">Save Report</button>
          </div>
        </div>
        <div class="report-preview" id="rb-preview"></div>
      </div>
    `;
    populateFieldDependentSelects();
    wireForm(container);
    await updatePreview();
  }

  function populateFieldDependentSelects() {
    const { report, fields } = state;
    const groupSel = document.getElementById('rb-groupby');
    const groupable = fields.filter((f) => GROUPABLE_TYPES.includes(f.type) && !(f.type === 'relation' && f.config.allowMultiple));
    groupSel.innerHTML = `<option value="">— none —</option>` + groupable.map((f) => `<option value="${f.id}" ${f.id === report.groupByFieldId ? 'selected' : ''}>${Util.escapeHtml(f.name)}</option>`).join('');

    document.getElementById('rb-agg-type').value = report.aggregation ? report.aggregation.type : 'count';
    renderAggFieldWrap();
    renderFilters();
  }

  function renderAggFieldWrap() {
    const { report, fields } = state;
    const wrap = document.getElementById('rb-agg-field-wrap');
    const aggType = document.getElementById('rb-agg-type').value;
    if (aggType === 'count') { wrap.innerHTML = ''; return; }
    const numericFields = fields.filter((f) => NUMERIC_TYPES.includes(f.type));
    wrap.innerHTML = `<select id="rb-agg-field">${numericFields.map((f) => `<option value="${f.id}" ${report.aggregation && f.id === report.aggregation.fieldId ? 'selected' : ''}>${Util.escapeHtml(f.name)}</option>`).join('')}</select>`;
  }

  function renderFilters() {
    const { report, fields } = state;
    const wrap = document.getElementById('rb-filters');
    wrap.innerHTML = (report.filters || []).map((f, i) => filterRowHtml(f, i, fields)).join('');
    wrap.querySelectorAll('.rb-filter-row').forEach((row, i) => {
      row.querySelector('.rb-filter-field').addEventListener('change', () => { report.filters[i].fieldId = row.querySelector('.rb-filter-field').value; report.filters[i].op = OPERATORS[fieldsTypeOf(report.filters[i].fieldId)][0].v; renderFilters(); updatePreview(); });
      const opSel = row.querySelector('.rb-filter-op');
      if (opSel) opSel.addEventListener('change', () => { report.filters[i].op = opSel.value; updatePreview(); });
      const valInput = row.querySelector('.rb-filter-value');
      if (valInput) valInput.addEventListener('input', () => { report.filters[i].value = valInput.value; updatePreview(); });
      row.querySelector('.rb-filter-remove').addEventListener('click', () => { report.filters.splice(i, 1); renderFilters(); updatePreview(); });
    });
  }

  function fieldsTypeOf(fieldId) {
    const f = state.fields.find((fl) => fl.id === fieldId);
    return f ? f.type : 'text';
  }

  function filterRowHtml(filter, i, fields) {
    const field = fields.find((f) => f.id === filter.fieldId) || fields[0];
    const type = field ? field.type : 'text';
    const ops = OPERATORS[type] || OPERATORS.text;
    const needsValue = !['is_true', 'is_false'].includes(filter.op);
    return `<div class="rb-filter-row" data-i="${i}">
      <select class="rb-filter-field">${fields.map((f) => `<option value="${f.id}" ${f.id === filter.fieldId ? 'selected' : ''}>${Util.escapeHtml(f.name)}</option>`).join('')}</select>
      <select class="rb-filter-op">${ops.map((o) => `<option value="${o.v}" ${o.v === filter.op ? 'selected' : ''}>${o.l}</option>`).join('')}</select>
      ${needsValue ? `<input type="text" class="rb-filter-value" value="${Util.escapeHtml(filter.value || '')}" placeholder="value">` : ''}
      <button type="button" class="btn-icon rb-filter-remove">✕</button>
    </div>`;
  }

  function wireForm(container) {
    const tableSel = document.getElementById('rb-table');
    tableSel.addEventListener('change', async () => {
      state.report.tableId = tableSel.value;
      state.report.groupByFieldId = null;
      state.report.filters = [];
      state.fields = await Schema.getFields(tableSel.value);
      populateFieldDependentSelects();
      await updatePreview();
    });
    document.getElementById('rb-chart-type').addEventListener('change', async () => { state.report.chartType = document.getElementById('rb-chart-type').value; await updatePreview(); });
    document.getElementById('rb-groupby').addEventListener('change', async () => { state.report.groupByFieldId = document.getElementById('rb-groupby').value || null; await updatePreview(); });
    document.getElementById('rb-agg-type').addEventListener('change', async () => {
      renderAggFieldWrap();
      await syncAggregationFromForm();
      await updatePreview();
    });
    const aggFieldWrap = document.getElementById('rb-agg-field-wrap');
    aggFieldWrap.addEventListener('change', async () => { await syncAggregationFromForm(); await updatePreview(); });

    document.getElementById('rb-add-filter').addEventListener('click', () => {
      const firstField = state.fields[0];
      if (!firstField) { App.showToast('This table has no fields to filter on.'); return; }
      state.report.filters = state.report.filters || [];
      state.report.filters.push({ fieldId: firstField.id, op: OPERATORS[firstField.type][0].v, value: '' });
      renderFilters();
      updatePreview();
    });

    document.getElementById('rb-save').addEventListener('click', onSave);
    const delBtn = document.getElementById('rb-delete');
    if (delBtn) delBtn.addEventListener('click', () => {
      App.confirmAction('Delete this report? Any dashboard widgets using it will show as missing.', async () => {
        await deleteReport(state.report.id);
        App.refreshSidebar();
        App.navigate('reports-list');
      });
    });
  }

  async function syncAggregationFromForm() {
    const aggType = document.getElementById('rb-agg-type').value;
    if (aggType === 'count') { state.report.aggregation = { type: 'count' }; return; }
    const fieldEl = document.getElementById('rb-agg-field');
    state.report.aggregation = { type: aggType, fieldId: fieldEl ? fieldEl.value : null };
  }

  async function updatePreview() {
    const preview = document.getElementById('rb-preview');
    const report = state.report;
    document.getElementById('rb-name') && (report.name = document.getElementById('rb-name').value);
    if (!report.tableId) { preview.innerHTML = `<div class="chart-empty">Choose a table first.</div>`; return; }
    const result = await runReport(report);
    preview.innerHTML = renderReportResult(report, result);
  }

  function renderReportResult(report, result, opts) {
    opts = opts || {};
    if (!report.groupByFieldId) {
      return Charts.renderKpiTile(opts.hideLabel ? '' : (report.name || 'Result'), result.total, { isCurrency: false });
    }
    if (result.groups.length === 0) return `<div class="chart-empty">No data to display</div>`;
    if (report.chartType === 'pie') return Charts.renderPieChart(result.groups);
    if (report.chartType === 'table') return Charts.renderTableReport(result.groups, { groupLabel: 'Group', valueLabel: 'Value' });
    return Charts.renderBarChart(result.groups);
  }

  async function onSave() {
    const name = document.getElementById('rb-name').value.trim() || 'Untitled Report';
    const report = state.report;
    if (state.isNew) {
      const created = await createReport({ ...report, name });
      state.isNew = false;
      state.report.id = created.id;
    } else {
      await updateReport(report.id, { ...report, name });
    }
    App.showToast('Report saved.');
    App.refreshSidebar();
  }

  async function renderList(container) {
    const reports = await getReports();
    container.innerHTML = `
      <div class="view-header">
        <h2>Reports</h2>
        <div class="view-actions"><button class="btn-primary" id="rl-new">+ New Report</button></div>
      </div>
      <div class="field-list" id="rl-list">
        ${reports.length === 0 ? '<div class="empty-state">No reports yet.</div>' : reports.map((r) => `
          <div class="field-row">
            <div class="field-row-main"><span class="field-name">${Util.escapeHtml(r.name)}</span></div>
            <div class="field-row-actions"><button class="btn-secondary rl-open" data-id="${r.id}">Open</button></div>
          </div>
        `).join('')}
      </div>
    `;
    container.querySelector('#rl-new').addEventListener('click', () => App.navigate('report-builder', {}));
    container.querySelectorAll('.rl-open').forEach((btn) => btn.addEventListener('click', () => App.navigate('report-builder', { reportId: btn.dataset.id })));
  }

  return {
    getReports, getReport, createReport, updateReport, deleteReport, runReport, render, renderList, renderReportResult,
    matchesFilter, OPERATORS, GROUPABLE_TYPES, groupRecords,
  };
})();
