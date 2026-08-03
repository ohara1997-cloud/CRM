// "Manage Tables" screen: create/rename/reorder/delete tables (objects).
const ManageTables = (() => {
  let state = null; // { tables, adding, editingTableId, deletingTableId }

  async function render(container) {
    const tables = await Schema.getTables();
    state = { tables, adding: false, editingTableId: null, deletingTableId: null };
    renderAll(container);
  }

  function renderAll(container) {
    container.innerHTML = `
      <div class="view-header">
        <h2>Manage Tables</h2>
      </div>
      <div class="field-list" id="mt-table-list"></div>
      <div id="mt-form-area"></div>
    `;
    renderTableList(container.querySelector('#mt-table-list'));
    renderFormArea(container.querySelector('#mt-form-area'));
  }

  function renderTableList(listEl) {
    const { tables } = state;
    if (tables.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No tables yet — add your first one below.</div>`;
      return;
    }
    listEl.innerHTML = tables.map((t, i) => `
      <div class="field-row" data-table-id="${t.id}">
        <div class="field-row-main">
          <span class="field-name">${Util.escapeHtml(t.pluralLabel)}</span>
        </div>
        <div class="field-row-actions">
          <button class="btn-icon mt-up" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button>
          <button class="btn-icon mt-down" ${i === tables.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
          <button class="btn-secondary mt-edit">Rename</button>
          <button class="btn-secondary mt-delete">Delete</button>
        </div>
      </div>
      <div class="mt-inline-area" data-table-id="${t.id}"></div>
    `).join('');

    listEl.querySelectorAll('.field-row').forEach((row, i) => {
      const tableId = row.dataset.tableId;
      const up = row.querySelector('.mt-up');
      const down = row.querySelector('.mt-down');
      if (up) up.addEventListener('click', async () => { await Schema.swapTableOrder(tableId, state.tables[i - 1].id); await refresh(); });
      if (down) down.addEventListener('click', async () => { await Schema.swapTableOrder(tableId, state.tables[i + 1].id); await refresh(); });
      row.querySelector('.mt-edit').addEventListener('click', () => { state.editingTableId = tableId; state.deletingTableId = null; renderInline(tableId); });
      row.querySelector('.mt-delete').addEventListener('click', () => { state.deletingTableId = tableId; state.editingTableId = null; renderInline(tableId); });
    });

    if (state.editingTableId) renderInline(state.editingTableId);
    if (state.deletingTableId) renderInline(state.deletingTableId);
  }

  function renderInline(tableId) {
    const area = document.querySelector(`.mt-inline-area[data-table-id="${tableId}"]`);
    if (!area) return;
    const table = state.tables.find((t) => t.id === tableId);

    if (state.editingTableId === tableId) {
      area.innerHTML = `
        <div class="field-form">
          <label class="cfg-row">Plural name (e.g. "Deals")
            <input type="text" id="mt-edit-plural" value="${Util.escapeHtml(table.pluralLabel)}">
          </label>
          <label class="cfg-row">Singular name (e.g. "Deal")
            <input type="text" id="mt-edit-singular" value="${Util.escapeHtml(table.singularLabel)}">
          </label>
          <div class="field-form-actions">
            <button class="btn-secondary" id="mt-edit-cancel">Cancel</button>
            <button class="btn-primary" id="mt-edit-save">Save</button>
          </div>
        </div>`;
      area.querySelector('#mt-edit-cancel').addEventListener('click', () => { state.editingTableId = null; refresh(); });
      area.querySelector('#mt-edit-save').addEventListener('click', async () => {
        const plural = area.querySelector('#mt-edit-plural').value.trim();
        const singular = area.querySelector('#mt-edit-singular').value.trim();
        if (!plural) { App.showToast('Table name is required.'); return; }
        await Schema.updateTable(tableId, { pluralLabel: plural, singularLabel: singular || plural, name: plural });
        state.editingTableId = null;
        await refresh();
        App.refreshSidebar();
      });
      return;
    }

    if (state.deletingTableId === tableId) {
      area.innerHTML = `
        <div class="field-form field-form-danger">
          <p>Type <strong>${Util.escapeHtml(table.pluralLabel)}</strong> to confirm deleting this table and all its data.</p>
          <input type="text" id="mt-delete-confirm-input" placeholder="${Util.escapeHtml(table.pluralLabel)}">
          <div class="field-form-actions">
            <button class="btn-secondary" id="mt-delete-cancel">Cancel</button>
            <button class="btn-danger" id="mt-delete-confirm">Delete Table</button>
          </div>
        </div>`;
      area.querySelector('#mt-delete-cancel').addEventListener('click', () => { state.deletingTableId = null; refresh(); });
      area.querySelector('#mt-delete-confirm').addEventListener('click', async () => {
        const input = area.querySelector('#mt-delete-confirm-input').value.trim();
        if (input !== table.pluralLabel) { App.showToast('Name doesn\'t match.'); return; }
        await Schema.deleteTable(tableId);
        state.deletingTableId = null;
        await refresh();
        App.refreshSidebar();
      });
      return;
    }

    area.innerHTML = '';
  }

  async function refresh() {
    state.tables = await Schema.getTables();
    const container = document.getElementById('main-content');
    renderTableList(container.querySelector('#mt-table-list'));
  }

  function renderFormArea(formArea) {
    if (!state.adding) {
      formArea.innerHTML = `<button class="btn-primary" id="mt-add-table">+ Add Table</button>`;
      formArea.querySelector('#mt-add-table').addEventListener('click', () => { state.adding = true; renderFormArea(formArea); });
      return;
    }
    formArea.innerHTML = `
      <div class="field-form">
        <h3>Add Table</h3>
        <label class="cfg-row">Plural name (e.g. "Deals")
          <input type="text" id="mt-new-plural" placeholder="Deals">
        </label>
        <label class="cfg-row">Singular name (e.g. "Deal")
          <input type="text" id="mt-new-singular" placeholder="Deal">
        </label>
        <div class="field-form-actions">
          <button class="btn-secondary" id="mt-new-cancel">Cancel</button>
          <button class="btn-primary" id="mt-new-save">Add Table</button>
        </div>
      </div>
    `;
    formArea.querySelector('#mt-new-cancel').addEventListener('click', () => { state.adding = false; renderFormArea(formArea); });
    formArea.querySelector('#mt-new-save').addEventListener('click', async () => {
      const plural = formArea.querySelector('#mt-new-plural').value.trim();
      const singular = formArea.querySelector('#mt-new-singular').value.trim();
      if (!plural) { App.showToast('Table name is required.'); return; }
      const table = await Schema.createTable({ name: plural, pluralLabel: plural, singularLabel: singular || plural });
      state.adding = false;
      await refresh();
      renderFormArea(formArea);
      App.refreshSidebar();
      App.navigate('table', { tableId: table.id });
    });
  }

  return { render };
})();
