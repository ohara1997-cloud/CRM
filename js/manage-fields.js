// "Manage Fields" screen: add/edit/reorder/delete fields on a table.
const ManageFields = (() => {
  let state = null; // { tableId, table, fields, editingFieldId, adding }

  async function render(container, tableId) {
    const table = await Schema.getTable(tableId);
    if (!table) {
      container.innerHTML = `<div class="empty-state">This table no longer exists.</div>`;
      return;
    }
    const fields = await Schema.getFields(tableId);
    state = { tableId, table, fields, editingFieldId: null, adding: false };
    await renderAll(container);
  }

  async function renderAll(container) {
    const { table, fields } = state;
    container.innerHTML = `
      <div class="view-header">
        <div>
          <button class="btn-link" id="mf-back">← Back to ${Util.escapeHtml(table.pluralLabel)}</button>
          <h2>Manage Fields</h2>
        </div>
      </div>
      <div class="field-list" id="mf-field-list"></div>
      <div id="mf-form-area"></div>
    `;
    container.querySelector('#mf-back').addEventListener('click', () => App.navigate('table', { tableId: state.tableId }));

    renderFieldList(container.querySelector('#mf-field-list'));
    renderFormArea(container.querySelector('#mf-form-area'));
  }

  function renderFieldList(listEl) {
    const { fields } = state;
    if (fields.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No fields yet — add your first one below.</div>`;
      return;
    }
    listEl.innerHTML = fields.map((f) => `
      <div class="field-row" data-field-id="${f.id}" draggable="true">
        <span class="drag-handle" title="Drag to reorder">⠿</span>
        <div class="field-row-main">
          <span class="field-name">${Util.escapeHtml(f.name)}</span>
          <span class="field-type-badge">${Util.escapeHtml(FieldTypes.TYPE_LABELS[f.type] || f.type)}</span>
        </div>
        <div class="field-row-actions">
          <button class="btn-secondary mf-edit">Edit</button>
          <button class="btn-secondary mf-delete">Delete</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('.field-row').forEach((row) => {
      const fieldId = row.dataset.fieldId;
      row.querySelector('.mf-edit').addEventListener('click', () => { state.editingFieldId = fieldId; state.adding = false; renderFormArea(document.getElementById('mf-form-area')); });
      row.querySelector('.mf-delete').addEventListener('click', () => onDeleteField(fieldId));
      wireDrag(row, listEl);
    });
  }

  let draggedFieldId = null;

  function wireDrag(row, listEl) {
    row.addEventListener('dragstart', () => {
      draggedFieldId = row.dataset.fieldId;
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', async () => {
      row.classList.remove('dragging');
      if (!draggedFieldId) return;
      draggedFieldId = null;
      const orderedIds = Array.from(listEl.querySelectorAll('.field-row')).map((r) => r.dataset.fieldId);
      await Schema.reorderFields(state.tableId, orderedIds);
      state.fields = await Schema.getFields(state.tableId);
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!draggedFieldId || draggedFieldId === row.dataset.fieldId) return;
      const draggedEl = listEl.querySelector(`.field-row[data-field-id="${draggedFieldId}"]`);
      if (!draggedEl) return;
      const rect = row.getBoundingClientRect();
      const insertBefore = e.clientY < rect.top + rect.height / 2;
      listEl.insertBefore(draggedEl, insertBefore ? row : row.nextSibling);
    });
  }

  async function onDeleteField(fieldId) {
    const count = await Schema.countRecordsUsingField(fieldId);
    const field = state.fields.find((f) => f.id === fieldId);
    const msg = count > 0
      ? `Delete "${field.name}"? ${count} record${count === 1 ? '' : 's'} have data in this field — that data will no longer be shown, though it stays in storage.`
      : `Delete "${field.name}"?`;
    App.confirmAction(msg, async () => {
      await Schema.deleteField(fieldId);
      await refresh();
    });
  }

  async function refresh() {
    state.fields = await Schema.getFields(state.tableId);
    const container = document.getElementById('main-content');
    renderFieldList(container.querySelector('#mf-field-list'));
    renderFormArea(container.querySelector('#mf-form-area'));
  }

  async function renderFormArea(formArea) {
    if (state.adding) {
      formArea.innerHTML = await fieldFormHtml(null);
      wireForm(formArea, null);
      return;
    }
    if (state.editingFieldId) {
      const field = state.fields.find((f) => f.id === state.editingFieldId);
      formArea.innerHTML = await fieldFormHtml(field);
      wireForm(formArea, field);
      return;
    }
    formArea.innerHTML = `<button class="btn-primary" id="mf-add-field">+ Add Field</button>`;
    formArea.querySelector('#mf-add-field').addEventListener('click', () => { state.adding = true; renderFormArea(formArea); });
  }

  async function fieldFormHtml(existingField) {
    const isEdit = !!existingField;
    const type = existingField ? existingField.type : 'text';
    const allTables = await Schema.getTables();
    const typeOptions = Object.keys(FieldTypes.TYPE_LABELS).map((t) => `<option value="${t}" ${t === type ? 'selected' : ''}>${FieldTypes.TYPE_LABELS[t]}</option>`).join('');
    const impl = FieldTypes.registry[type];
    const configHtml = impl.renderConfigForm(existingField ? existingField.config : {}, allTables, state.tableId);

    return `
      <div class="field-form">
        <h3>${isEdit ? 'Edit Field' : 'Add Field'}</h3>
        <label class="cfg-row">Field name
          <input type="text" id="ff-name" value="${Util.escapeHtml(existingField ? existingField.name : '')}" placeholder="e.g. Deal Value">
        </label>
        <label class="cfg-row">Field type
          <select id="ff-type" ${isEdit ? 'disabled' : ''}>${typeOptions}</select>
        </label>
        ${isEdit ? '<div class="field-hint">Field type can\'t be changed after creation. Delete and re-add the field to change its type.</div>' : ''}
        <label class="cfg-row cfg-row-inline">
          <input type="checkbox" id="ff-required" ${existingField && existingField.required ? 'checked' : ''}>
          Required
        </label>
        <div id="ff-config">${configHtml}</div>
        <div class="field-form-actions">
          <button class="btn-secondary" id="ff-cancel">Cancel</button>
          <button class="btn-primary" id="ff-save">${isEdit ? 'Save Changes' : 'Add Field'}</button>
        </div>
      </div>
    `;
  }

  function wireForm(formArea, existingField) {
    const typeSelect = formArea.querySelector('#ff-type');
    wireConfigExtras(formArea, typeSelect.value);

    if (!existingField) {
      typeSelect.addEventListener('change', async () => {
        const allTables = await Schema.getTables();
        const impl = FieldTypes.registry[typeSelect.value];
        formArea.querySelector('#ff-config').innerHTML = impl.renderConfigForm({}, allTables, state.tableId);
        wireConfigExtras(formArea, typeSelect.value);
      });
    }

    formArea.querySelector('#ff-cancel').addEventListener('click', () => {
      state.adding = false;
      state.editingFieldId = null;
      renderFormArea(formArea);
    });

    formArea.querySelector('#ff-save').addEventListener('click', async () => {
      const name = formArea.querySelector('#ff-name').value.trim();
      if (!name) { App.showToast('Field name is required.'); return; }
      const type = typeSelect.value;
      const required = formArea.querySelector('#ff-required').checked;
      const impl = FieldTypes.registry[type];
      const config = impl.readConfigForm ? impl.readConfigForm() : {};

      if (type === 'relation' && !config.relatedTableId) {
        App.showToast('Choose a table for this relation to link to.');
        return;
      }

      if (existingField) {
        await Schema.updateField(existingField.id, { name, required, config });
      } else {
        await Schema.createField(state.tableId, { name, type, required, config });
      }
      state.adding = false;
      state.editingFieldId = null;
      await refresh();
    });
  }

  function wireConfigExtras(formArea, type) {
    if (type === 'select') {
      const list = formArea.querySelector('#cfg-options-list');
      const addBtn = formArea.querySelector('#cfg-add-option');
      if (addBtn) {
        addBtn.addEventListener('click', () => {
          const div = document.createElement('div');
          div.innerHTML = FieldTypes.newOptionRowHtml(list.children.length);
          list.appendChild(div.firstElementChild);
        });
      }
      if (list) {
        list.addEventListener('click', (e) => {
          const removeBtn = e.target.closest('.cfg-remove-option');
          if (removeBtn) removeBtn.closest('.cfg-option-row').remove();
        });
      }
    }
  }

  return { render };
})();
