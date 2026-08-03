// Record detail slide-over panel: a form for every field on a record, with
// an explicit Save button — edits are staged in a local draft and only sent
// to the server (one write) when Save is clicked, so it's always clear
// whether a record (new or existing) has actually been saved.
const RecordDetail = (() => {
  let overlayEl = null;
  let state = null; // { tableId, table, fields, mode: 'edit'|'create', record, draftValues, dirty, onClose }

  async function open(tableId, recordId, onClose) {
    close();
    const table = await Schema.getTable(tableId);
    const fields = await Schema.getFields(tableId);
    const record = await Records.getRecord(recordId);
    if (!table || !record) {
      App.showToast('That record no longer exists.');
      if (onClose) onClose();
      return;
    }
    state = { tableId, table, fields, mode: 'edit', record, draftValues: Object.assign({}, record.values), dirty: false, onClose };
    render();
  }

  async function openNew(tableId, onClose) {
    close();
    const table = await Schema.getTable(tableId);
    const fields = await Schema.getFields(tableId);
    if (!table) {
      if (onClose) onClose();
      return;
    }
    const draftValues = {};
    fields.forEach((f) => { if (f.defaultValue !== null && f.defaultValue !== undefined) draftValues[f.id] = f.defaultValue; });
    state = { tableId, table, fields, mode: 'create', record: null, draftValues, dirty: false, onClose };
    render();
  }

  function render() {
    overlayEl = document.createElement('div');
    overlayEl.className = 'detail-overlay';
    overlayEl.innerHTML = `
      <div class="detail-panel">
        <div class="detail-header">
          <h3 id="detail-title"></h3>
          <div class="detail-header-actions">
            <span class="detail-dirty-indicator" id="detail-dirty-indicator">Unsaved changes</span>
            <button class="btn-secondary" id="detail-delete">Delete</button>
            <button class="btn-primary" id="detail-save">Save</button>
            <button class="btn-icon" id="detail-close" title="Close">✕</button>
          </div>
        </div>
        <div class="detail-body" id="detail-body"></div>
      </div>
    `;
    document.body.appendChild(overlayEl);

    overlayEl.querySelector('#detail-close').addEventListener('click', () => confirmCloseIfDirty(() => close()));
    overlayEl.addEventListener('mousedown', (e) => { if (e.target === overlayEl) confirmCloseIfDirty(() => close()); });
    overlayEl.querySelector('#detail-save').addEventListener('click', handleSave);
    overlayEl.querySelector('#detail-delete').addEventListener('click', () => {
      App.confirmAction(`Delete this ${state.table.singularLabel.toLowerCase()}? This cannot be undone.`, async () => {
        await Records.deleteRecord(state.record.id);
        close();
      });
    });

    renderTitle();
    renderHeaderState();
    renderBody();
  }

  function close() {
    if (overlayEl) {
      const cb = state && state.onClose;
      overlayEl.remove();
      overlayEl = null;
      const closedState = state;
      state = null;
      if (cb) cb(closedState);
    }
  }

  function confirmCloseIfDirty(afterClose) {
    if (!state || !state.dirty) { afterClose(); return; }
    const noun = state.table.singularLabel.toLowerCase();
    const message = state.mode === 'create'
      ? `Discard this new ${noun}? It hasn't been saved.`
      : `Discard your unsaved changes to this ${noun}?`;
    App.confirmAction(message, () => afterClose());
  }

  function markDirty() {
    state.dirty = true;
    renderHeaderState();
  }

  function renderHeaderState() {
    if (!overlayEl) return;
    const saveBtn = overlayEl.querySelector('#detail-save');
    const deleteBtn = overlayEl.querySelector('#detail-delete');
    const dirtyIndicator = overlayEl.querySelector('#detail-dirty-indicator');
    saveBtn.disabled = state.mode === 'edit' && !state.dirty;
    deleteBtn.style.display = state.mode === 'create' ? 'none' : '';
    dirtyIndicator.classList.toggle('show', state.dirty);
  }

  function renderTitle() {
    const titleEl = overlayEl.querySelector('#detail-title');
    if (state.mode === 'create') {
      const primaryField = state.fields.find((f) => f.id === state.table.primaryFieldId);
      const draftTitle = primaryField ? state.draftValues[primaryField.id] : null;
      titleEl.textContent = draftTitle ? String(draftTitle) : `New ${state.table.singularLabel}`;
    } else {
      Records.getRecordLabel(state.tableId, { values: state.draftValues }).then((label) => {
        if (overlayEl) titleEl.textContent = label;
      });
    }
  }

  async function handleSave() {
    const saveBtn = overlayEl.querySelector('#detail-save');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      if (state.mode === 'create') {
        const rec = await Records.createRecord(state.tableId, state.draftValues);
        state.mode = 'edit';
        state.record = rec;
      } else {
        const rec = await Records.updateRecord(state.record.id, state.draftValues);
        state.record = rec;
      }
      state.dirty = false;
      App.showToast(`${state.table.singularLabel} saved.`);
      renderTitle();
    } catch (e) {
      App.showToast(`Couldn't save: ${e.message}`);
    } finally {
      saveBtn.textContent = 'Save';
      renderHeaderState();
    }
  }

  function renderBody() {
    const body = overlayEl.querySelector('#detail-body');
    if (state.fields.length === 0) {
      body.innerHTML = `<div class="empty-state">No fields defined on this table yet.</div>`;
      return;
    }
    body.innerHTML = state.fields.map((f) => `
      <div class="detail-field-row" data-field-id="${f.id}">
        <label class="detail-field-label">${Util.escapeHtml(f.name)}</label>
        <div class="detail-field-control" id="detail-control-${f.id}"></div>
      </div>
    `).join('');

    state.fields.forEach((field) => renderFieldControl(field));
  }

  async function renderFieldControl(field) {
    const controlEl = overlayEl.querySelector(`#detail-control-${field.id}`);
    if (!controlEl) return;
    const value = state.draftValues[field.id];

    if (field.type === 'relation') {
      const resolved = await Records.resolveRelation(field, value);
      if (!overlayEl) return;
      controlEl.innerHTML = relationControlHtml(field, resolved);
      wireRelationControl(controlEl, field);
      return;
    }

    const impl = FieldTypes.registry[field.type];
    const elId = `detail-input-${field.id}`;
    controlEl.innerHTML = impl.renderEditorInput(field, value, elId);
    const input = document.getElementById(elId);

    const applyChange = () => {
      state.draftValues[field.id] = impl.readEditorValue(elId);
      if (field.id === state.table.primaryFieldId) renderTitle();
      markDirty();
    };

    if (field.type === 'checkbox') {
      input.addEventListener('change', applyChange);
    } else {
      input.addEventListener('input', applyChange);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && field.type !== 'longtext') { e.preventDefault(); overlayEl.querySelector('#detail-save').click(); }
      });
    }
  }

  function relationControlHtml(field, resolved) {
    const items = field.config.allowMultiple ? (resolved || []) : (resolved ? [resolved] : []);
    const chips = items.map((r) => `<span class="pill pill-chip ${r.exists ? '' : 'pill-muted'}" data-related-id="${r.id}" data-exists="${r.exists}">
        <span class="chip-label">${Util.escapeHtml(r.label)}</span>
        <button type="button" class="chip-remove" data-remove-id="${r.id}">✕</button>
      </span>`).join('');
    const canAddMore = field.config.allowMultiple || items.length === 0;
    return `<div class="relation-control">
      <div class="relation-chips">${chips}</div>
      ${canAddMore ? `<button type="button" class="btn-link relation-add" id="relation-add-${field.id}">+ Add</button>` : ''}
    </div>`;
  }

  function wireRelationControl(controlEl, field) {
    controlEl.querySelectorAll('.chip-label').forEach((label) => {
      label.addEventListener('click', () => {
        const chip = label.closest('.pill-chip');
        if (chip.dataset.exists !== 'true') return;
        const relatedId = chip.dataset.relatedId;
        const relatedTableId = field.config.relatedTableId;
        const returnTableId = state.tableId;
        confirmCloseIfDirty(() => {
          close();
          open(relatedTableId, relatedId, () => {
            const container = document.getElementById('main-content');
            if (container) App.navigate('table', { tableId: returnTableId });
          });
        });
      });
    });
    controlEl.querySelectorAll('.chip-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.removeId;
        if (field.config.allowMultiple) {
          const current = Array.isArray(state.draftValues[field.id]) ? state.draftValues[field.id] : [];
          state.draftValues[field.id] = current.filter((v) => v !== id);
        } else {
          state.draftValues[field.id] = null;
        }
        markDirty();
        renderFieldControl(field);
      });
    });
    const addBtn = controlEl.querySelector('.relation-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        Picker.open(addBtn, field, state.draftValues[field.id], (newValue) => {
          state.draftValues[field.id] = newValue;
          markDirty();
          renderFieldControl(field);
        });
      });
    }
  }

  return { open, openNew, close };
})();
