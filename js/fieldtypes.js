// Registry of field types. Each entry describes how a field of that type
// renders/edits in the grid and the record-detail form, and how its
// "add/edit field" config sub-form works. This is the single place to touch
// when adding a new field type.
const FieldTypes = (() => {
  const TYPE_LABELS = {
    text: 'Text',
    number: 'Number',
    currency: 'Currency',
    date: 'Date',
    select: 'Dropdown',
    checkbox: 'Checkbox',
    longtext: 'Long text',
    relation: 'Relation (link to another table)',
  };

  const PALETTE = ['#60a5fa', '#34d399', '#f472b6', '#fbbf24', '#f87171', '#a78bfa', '#22d3ee', '#94a3b8'];

  const registry = {
    text: {
      inlineEditable: true,
      renderView(field, value) {
        return Util.escapeHtml(Util.truncate(value || '', 60));
      },
      renderEditorInput(field, value, elId) {
        return `<input type="text" id="${elId}" class="field-input" value="${Util.escapeHtml(value || '')}">`;
      },
      readEditorValue(elId) {
        return document.getElementById(elId).value;
      },
      renderConfigForm() { return ''; },
      readConfigForm() { return {}; },
      formatCsv(field, value) { return value || ''; },
    },

    number: {
      inlineEditable: true,
      renderView(field, value) {
        return value === undefined || value === null || value === '' ? '' : Util.formatNumber(value, field.config.decimals || 0);
      },
      renderEditorInput(field, value, elId) {
        return `<input type="number" step="any" id="${elId}" class="field-input" value="${value !== undefined && value !== null ? value : ''}">`;
      },
      readEditorValue(elId) {
        const v = document.getElementById(elId).value;
        return v === '' ? null : Number(v);
      },
      renderConfigForm(config) {
        const decimals = config.decimals || 0;
        return `<label class="cfg-row">Decimal places
          <select id="cfg-decimals">
            ${[0, 1, 2, 3, 4].map((d) => `<option value="${d}" ${d === decimals ? 'selected' : ''}>${d}</option>`).join('')}
          </select>
        </label>`;
      },
      readConfigForm() {
        return { decimals: Number(document.getElementById('cfg-decimals').value) };
      },
      formatCsv(field, value) { return value === undefined || value === null ? '' : String(value); },
    },

    currency: {
      inlineEditable: true,
      renderView(field, value) {
        return value === undefined || value === null || value === '' ? '' : Util.formatCurrency(value, field.config.currencySymbol, field.config.decimals);
      },
      renderEditorInput(field, value, elId) {
        return `<input type="number" step="any" id="${elId}" class="field-input" value="${value !== undefined && value !== null ? value : ''}">`;
      },
      readEditorValue(elId) {
        const v = document.getElementById(elId).value;
        return v === '' ? null : Number(v);
      },
      renderConfigForm(config) {
        const symbol = config.currencySymbol || '$';
        const decimals = config.decimals !== undefined ? config.decimals : 2;
        return `<label class="cfg-row">Symbol
            <select id="cfg-symbol">
              ${['$', '£', '€'].map((s) => `<option value="${s}" ${s === symbol ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </label>
          <label class="cfg-row">Decimal places
            <select id="cfg-decimals">
              ${[0, 1, 2].map((d) => `<option value="${d}" ${d === decimals ? 'selected' : ''}>${d}</option>`).join('')}
            </select>
          </label>`;
      },
      readConfigForm() {
        return {
          currencySymbol: document.getElementById('cfg-symbol').value,
          decimals: Number(document.getElementById('cfg-decimals').value),
        };
      },
      formatCsv(field, value) { return value === undefined || value === null ? '' : String(value); },
    },

    date: {
      inlineEditable: true,
      renderView(field, value) {
        return value ? Util.formatDate(value) : '';
      },
      renderEditorInput(field, value, elId) {
        return `<input type="date" id="${elId}" class="field-input" value="${value || ''}">`;
      },
      readEditorValue(elId) {
        const v = document.getElementById(elId).value;
        return v || null;
      },
      renderConfigForm() { return ''; },
      readConfigForm() { return {}; },
      formatCsv(field, value) { return value || ''; },
    },

    select: {
      inlineEditable: true,
      renderView(field, value) {
        const opt = (field.config.options || []).find((o) => o.id === value);
        if (!opt) return value ? '<span class="pill pill-muted">(removed option)</span>' : '';
        return `<span class="pill" style="background:${opt.color}22;color:${opt.color};border-color:${opt.color}55">${Util.escapeHtml(opt.label)}</span>`;
      },
      renderEditorInput(field, value, elId) {
        const opts = field.config.options || [];
        return `<select id="${elId}" class="field-input">
          <option value="">—</option>
          ${opts.map((o) => `<option value="${o.id}" ${o.id === value ? 'selected' : ''}>${Util.escapeHtml(o.label)}</option>`).join('')}
        </select>`;
      },
      readEditorValue(elId) {
        return document.getElementById(elId).value || null;
      },
      renderConfigForm(config) {
        const options = config.options || [];
        return `<div class="cfg-row cfg-options">
          <div class="cfg-label">Options</div>
          <div id="cfg-options-list">
            ${options.map((o, i) => optionRow(o, i)).join('')}
          </div>
          <button type="button" class="btn-link" id="cfg-add-option">+ Add option</button>
        </div>`;
      },
      readConfigForm() {
        const rows = document.querySelectorAll('#cfg-options-list .cfg-option-row');
        const options = [];
        rows.forEach((row) => {
          const id = row.dataset.optionId;
          const label = row.querySelector('.cfg-option-label').value.trim();
          const color = row.querySelector('.cfg-option-color').value;
          if (label) options.push({ id, label, color });
        });
        return { options };
      },
      formatCsv(field, value) {
        const opt = (field.config.options || []).find((o) => o.id === value);
        return opt ? opt.label : '';
      },
    },

    checkbox: {
      inlineEditable: false,
      directToggle: true,
      renderView(field, value) {
        return value ? '<span class="check">✓</span>' : '';
      },
      renderEditorInput(field, value, elId) {
        return `<input type="checkbox" id="${elId}" class="field-input" ${value ? 'checked' : ''}>`;
      },
      readEditorValue(elId) {
        return document.getElementById(elId).checked;
      },
      renderConfigForm() { return ''; },
      readConfigForm() { return {}; },
      formatCsv(field, value) { return value ? 'Yes' : 'No'; },
    },

    longtext: {
      inlineEditable: false,
      opensDetailOnClick: true,
      renderView(field, value) {
        return Util.escapeHtml(Util.truncate((value || '').split('\n')[0], 40));
      },
      renderEditorInput(field, value, elId) {
        return `<textarea id="${elId}" class="field-input field-textarea" rows="4">${Util.escapeHtml(value || '')}</textarea>`;
      },
      readEditorValue(elId) {
        return document.getElementById(elId).value;
      },
      renderConfigForm() { return ''; },
      readConfigForm() { return {}; },
      formatCsv(field, value) { return value || ''; },
    },

    relation: {
      inlineEditable: false,
      opensPicker: true,
      renderConfigForm(config, tables, currentTableId) {
        const options = (tables || []).filter((t) => t.id !== currentTableId);
        return `<label class="cfg-row">Links to table
            <select id="cfg-related-table">
              ${options.map((t) => `<option value="${t.id}" ${t.id === config.relatedTableId ? 'selected' : ''}>${Util.escapeHtml(t.pluralLabel)}</option>`).join('')}
            </select>
          </label>
          <label class="cfg-row cfg-row-inline">
            <input type="checkbox" id="cfg-allow-multiple" ${config.allowMultiple ? 'checked' : ''}>
            Allow linking multiple records
          </label>`;
      },
      readConfigForm() {
        return {
          relatedTableId: document.getElementById('cfg-related-table').value,
          allowMultiple: document.getElementById('cfg-allow-multiple').checked,
        };
      },
    },
  };

  function optionRow(o, i) {
    const color = o.color || PALETTE[i % PALETTE.length];
    return `<div class="cfg-option-row" data-option-id="${o.id}">
      <input type="color" class="cfg-option-color" value="${color}">
      <input type="text" class="cfg-option-label" value="${Util.escapeHtml(o.label)}" placeholder="Option label">
      <button type="button" class="btn-icon cfg-remove-option" title="Remove option">✕</button>
    </div>`;
  }

  function newOptionRowHtml(index) {
    return optionRow({ id: DB.genId('opt'), label: '' }, index);
  }

  return { registry, TYPE_LABELS, PALETTE, newOptionRowHtml };
})();
