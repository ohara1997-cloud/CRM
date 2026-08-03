// Spreadsheet-style grid view for a single table.
const Grid = (() => {
  let state = null; // { tableId, table, fields, records, searchText, sortFieldId, sortDirection }

  async function render(container, tableId) {
    const table = await Schema.getTable(tableId);
    if (!table) {
      container.innerHTML = `<div class="empty-state">This table no longer exists.</div>`;
      return;
    }
    const fields = await Schema.getFields(tableId);
    const records = await Records.getRecordsForTable(tableId);
    state = { tableId, table, fields, records, searchText: '', sortFieldId: null, sortDirection: 'asc' };

    container.innerHTML = `
      <div class="view-header">
        <h2>${Util.escapeHtml(table.pluralLabel)}</h2>
        <div class="view-actions">
          <input type="text" class="search-input" id="grid-search" placeholder="Search...">
          <button class="btn-secondary" id="grid-manage-fields">Manage Fields</button>
          <button class="btn-secondary" id="grid-export-csv">Export CSV</button>
          <button class="btn-primary" id="grid-new-record">+ New ${Util.escapeHtml(table.singularLabel)}</button>
        </div>
      </div>
      <div id="grid-body-wrap"></div>
    `;

    container.querySelector('#grid-manage-fields').addEventListener('click', () => App.navigate('manage-fields', { tableId }));
    container.querySelector('#grid-export-csv').addEventListener('click', () => ExportImport.exportTableCsv(tableId));
    container.querySelector('#grid-new-record').addEventListener('click', () => {
      RecordDetail.openNew(tableId, () => render(document.getElementById('main-content'), tableId));
    });
    const searchInput = container.querySelector('#grid-search');
    searchInput.addEventListener('input', () => {
      state.searchText = searchInput.value;
      renderBody();
    });

    renderBody();
  }

  async function renderBody() {
    const wrap = document.getElementById('grid-body-wrap');
    if (!wrap || !state) return;
    const { table, fields, records, searchText } = state;

    if (fields.length === 0) {
      wrap.innerHTML = `<div class="empty-state">No fields yet. <button class="btn-link" id="grid-empty-manage-fields">Add a field</button> to get started.</div>`;
      wrap.querySelector('#grid-empty-manage-fields').addEventListener('click', () => App.navigate('manage-fields', { tableId: table.id }));
      return;
    }

    const q = (searchText || '').toLowerCase();
    let visibleRecords = records.filter((r) => {
      if (!q) return true;
      return fields.some((f) => {
        const view = renderCellText(f, r.values[f.id]);
        return view.toLowerCase().includes(q);
      });
    });

    if (records.length === 0) {
      wrap.innerHTML = `<div class="empty-state">No ${Util.escapeHtml(table.pluralLabel.toLowerCase())} yet. Click "+ New ${Util.escapeHtml(table.singularLabel)}" to add one.</div>`;
      return;
    }
    if (visibleRecords.length === 0) {
      wrap.innerHTML = `<div class="empty-state">No results match your search.</div>`;
      return;
    }

    const sortField = state.sortFieldId ? fields.find((f) => f.id === state.sortFieldId) : null;
    if (sortField) visibleRecords = await sortRecords(visibleRecords, sortField, state.sortDirection);

    wrap.innerHTML = `
      <table class="data-grid">
        <thead>
          <tr>
            <th class="col-expand"></th>
            ${fields.map((f) => {
              const isActive = state.sortFieldId === f.id;
              const arrow = isActive ? (state.sortDirection === 'asc' ? ' ↑' : ' ↓') : '';
              return `<th class="col-sortable" data-field-id="${f.id}">${Util.escapeHtml(f.name)}${arrow}</th>`;
            }).join('')}
            <th class="col-delete"></th>
          </tr>
        </thead>
        <tbody>
          ${visibleRecords.map((r) => rowHtml(r, fields)).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('.col-sortable').forEach((th) => {
      th.addEventListener('click', () => onHeaderClick(th.dataset.fieldId));
    });
    wrap.querySelectorAll('.row-expand').forEach((btn) => {
      btn.addEventListener('click', () => {
        RecordDetail.open(table.id, btn.dataset.recordId, () => render(document.getElementById('main-content'), table.id));
      });
    });
    wrap.querySelectorAll('.row-delete').forEach((btn) => {
      btn.addEventListener('click', () => {
        App.confirmAction(`Delete this ${table.singularLabel.toLowerCase()}? This cannot be undone.`, async () => {
          await Records.deleteRecord(btn.dataset.recordId);
          render(document.getElementById('main-content'), table.id);
        });
      });
    });
    wrap.querySelectorAll('.grid-cell').forEach((cell) => {
      cell.addEventListener('click', () => onCellClick(cell));
    });
    fillRelationCells(wrap);
  }

  function onHeaderClick(fieldId) {
    if (state.sortFieldId === fieldId) {
      state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      state.sortFieldId = fieldId;
      state.sortDirection = 'asc';
    }
    renderBody();
  }

  function isBlankValue(field, raw) {
    if (field.type === 'checkbox') return false;
    if (Array.isArray(raw)) return raw.length === 0;
    return raw === null || raw === undefined || raw === '';
  }

  function syncSortKey(field, raw) {
    if (field.type === 'number' || field.type === 'currency') return Number(raw) || 0;
    if (field.type === 'checkbox') return raw ? 1 : 0;
    if (field.type === 'select') {
      const opt = (field.config.options || []).find((o) => o.id === raw);
      return opt ? opt.label.toLowerCase() : '';
    }
    return String(raw || '').toLowerCase();
  }

  async function sortRecords(records, field, direction) {
    let keyFn;
    if (field.type === 'relation') {
      const keys = new Map();
      for (const r of records) {
        const resolved = await Records.resolveRelation(field, r.values[field.id]);
        const label = field.config.allowMultiple
          ? (resolved && resolved.length ? resolved.map((x) => x.label).join(', ') : '')
          : (resolved ? resolved.label : '');
        keys.set(r.id, (label || '').toLowerCase());
      }
      keyFn = (r) => keys.get(r.id);
    } else {
      keyFn = (r) => syncSortKey(field, r.values[field.id]);
    }

    return records.slice().sort((a, b) => {
      const aBlank = isBlankValue(field, a.values[field.id]);
      const bBlank = isBlankValue(field, b.values[field.id]);
      if (aBlank && bBlank) return 0;
      if (aBlank) return 1;
      if (bBlank) return -1;
      const ka = keyFn(a);
      const kb = keyFn(b);
      const cmp = typeof ka === 'number' ? ka - kb : String(ka).localeCompare(String(kb));
      return direction === 'desc' ? -cmp : cmp;
    });
  }

  function rowHtml(record, fields) {
    return `<tr data-record-id="${record.id}">
      <td class="col-expand"><button class="btn-icon row-expand" data-record-id="${record.id}" title="Open">⤢</button></td>
      ${fields.map((f) => `<td class="grid-cell" data-field-id="${f.id}" data-record-id="${record.id}" data-type="${f.type}">${cellViewHtml(f, record.values[f.id])}</td>`).join('')}
      <td class="col-delete"><button class="btn-icon row-delete" data-record-id="${record.id}" title="Delete">🗑</button></td>
    </tr>`;
  }

  function cellViewHtml(field, value) {
    if (field.type === 'relation') return relationCellPlaceholderHtml(field, value);
    const impl = FieldTypes.registry[field.type];
    return impl ? impl.renderView(field, value) : Util.escapeHtml(value || '');
  }

  function renderCellText(field, value) {
    const html = cellViewHtml(field, value);
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    return tmp.textContent || '';
  }

  function relationCellPlaceholderHtml(field, value) {
    // Rendered synchronously as a placeholder, then filled in asynchronously
    // once labels are resolved (relation resolution needs a DB round trip).
    const hasValue = field.config.allowMultiple ? Array.isArray(value) && value.length > 0 : !!value;
    return `<span class="relation-cell-loading" data-loading="1">${hasValue ? '…' : ''}</span>`;
  }

  async function fillRelationCells(container) {
    const cells = container.querySelectorAll('.grid-cell[data-type="relation"]');
    for (const cell of cells) {
      const fieldId = cell.dataset.fieldId;
      const recordId = cell.dataset.recordId;
      const field = state.fields.find((f) => f.id === fieldId);
      const record = state.records.find((r) => r.id === recordId);
      if (!field || !record) continue;
      const resolved = await Records.resolveRelation(field, record.values[fieldId]);
      cell.innerHTML = relationChipsHtml(field, resolved);
    }
  }

  function relationChipsHtml(field, resolved) {
    if (field.config.allowMultiple) {
      const items = resolved || [];
      if (items.length === 0) return '';
      const shown = items.slice(0, 2);
      const extra = items.length - shown.length;
      return shown.map((r) => `<span class="pill ${r.exists ? '' : 'pill-muted'}">${Util.escapeHtml(r.label)}</span>`).join(' ') +
        (extra > 0 ? ` <span class="pill pill-muted">+${extra} more</span>` : '');
    } else {
      if (!resolved) return '';
      return `<span class="pill ${resolved.exists ? '' : 'pill-muted'}">${Util.escapeHtml(resolved.label)}</span>`;
    }
  }

  function onCellClick(cell) {
    const fieldId = cell.dataset.fieldId;
    const recordId = cell.dataset.recordId;
    const field = state.fields.find((f) => f.id === fieldId);
    const record = state.records.find((r) => r.id === recordId);
    if (!field || !record) return;
    const impl = FieldTypes.registry[field.type];

    if (field.type === 'relation') {
      Picker.open(cell, field, record.values[fieldId], async (newValue) => {
        record.values[fieldId] = newValue;
        await Records.updateRecord(recordId, { [fieldId]: newValue });
        const resolved = await Records.resolveRelation(field, newValue);
        cell.innerHTML = relationChipsHtml(field, resolved);
      });
      return;
    }

    if (impl.opensDetailOnClick) {
      RecordDetail.open(state.tableId, recordId, () => render(document.getElementById('main-content'), state.tableId));
      return;
    }

    if (impl.directToggle) {
      const newValue = !record.values[fieldId];
      record.values[fieldId] = newValue;
      Records.updateRecord(recordId, { [fieldId]: newValue });
      cell.innerHTML = impl.renderView(field, newValue);
      return;
    }

    if (impl.inlineEditable && !cell.querySelector('.field-input')) {
      startInlineEdit(cell, field, record);
    }
  }

  function startInlineEdit(cell, field, record) {
    const impl = FieldTypes.registry[field.type];
    const elId = `cell-editor-${field.id}-${record.id}`;
    cell.innerHTML = impl.renderEditorInput(field, record.values[field.id], elId);
    const input = document.getElementById(elId);
    input.focus();
    if (input.select) input.select();

    let saved = false;
    const save = async () => {
      if (saved) return;
      saved = true;
      const newValue = impl.readEditorValue(elId);
      record.values[field.id] = newValue;
      await Records.updateRecord(record.id, { [field.id]: newValue });
      cell.innerHTML = impl.renderView(field, newValue);
    };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      if (e.key === 'Escape') { saved = true; cell.innerHTML = impl.renderView(field, record.values[field.id]); }
    });
  }

  function currentState() { return state; }

  return { render, currentState, cellViewHtml, relationChipsHtml, sortRecords };
})();
