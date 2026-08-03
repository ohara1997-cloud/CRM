// Reusable searchable popover for choosing related record(s). Used from both
// grid cells and the record-detail panel — only the anchor element differs.
const Picker = (() => {
  let popoverEl = null;
  let outsideClickHandler = null;

  function close() {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
    if (outsideClickHandler) {
      document.removeEventListener('mousedown', outsideClickHandler, true);
      outsideClickHandler = null;
    }
  }

  // field: the relation field definition
  // currentValue: string id (single) or array of ids (multi)
  // anchorEl: element to position the popover against
  // onChange(newValue): called whenever the selection changes
  async function open(anchorEl, field, currentValue, onChange) {
    close();

    const targetTableId = field.config.relatedTableId;
    const targetTable = await Schema.getTable(targetTableId);
    if (!targetTable) {
      App.showToast('The table this field links to no longer exists.');
      return;
    }
    let allRecords = await Records.getRecordsForTable(targetTableId);
    let labeled = await Promise.all(allRecords.map(async (r) => ({
      id: r.id,
      label: await Records.getRecordLabel(targetTableId, r),
    })));

    let selected = field.config.allowMultiple
      ? (Array.isArray(currentValue) ? currentValue.slice() : [])
      : (currentValue || null);

    popoverEl = document.createElement('div');
    popoverEl.className = 'picker-popover';
    popoverEl.innerHTML = `
      <input type="text" class="picker-search" placeholder="Search or add ${Util.escapeHtml(targetTable.pluralLabel)}...">
      <div class="picker-list"></div>
    `;
    document.body.appendChild(popoverEl);
    positionNear(popoverEl, anchorEl);

    const searchInput = popoverEl.querySelector('.picker-search');
    const listEl = popoverEl.querySelector('.picker-list');

    function renderList(filterText) {
      const q = (filterText || '').toLowerCase();
      const trimmed = (filterText || '').trim();
      const filtered = labeled.filter((r) => r.label.toLowerCase().includes(q));
      const exactMatch = trimmed && labeled.some((r) => r.label.toLowerCase() === trimmed.toLowerCase());
      const createRow = trimmed && !exactMatch
        ? `<div class="picker-item picker-create" data-action="create">+ Add "${Util.escapeHtml(trimmed)}" as new ${Util.escapeHtml(targetTable.singularLabel)}</div>`
        : '';

      if (filtered.length === 0 && !createRow) {
        listEl.innerHTML = `<div class="picker-empty">No matches</div>`;
        return;
      }
      listEl.innerHTML = createRow + filtered.map((r) => {
        const isSelected = field.config.allowMultiple ? selected.includes(r.id) : selected === r.id;
        return `<div class="picker-item ${isSelected ? 'selected' : ''}" data-id="${r.id}">
          ${field.config.allowMultiple ? `<span class="picker-check">${isSelected ? '✓' : ''}</span>` : ''}
          <span>${Util.escapeHtml(r.label)}</span>
        </div>`;
      }).join('');
    }

    async function createAndSelect(name) {
      const values = targetTable.primaryFieldId ? { [targetTable.primaryFieldId]: name } : {};
      const rec = await Records.createRecord(targetTableId, values);
      const label = await Records.getRecordLabel(targetTableId, rec);
      labeled = labeled.concat([{ id: rec.id, label }]);

      if (field.config.allowMultiple) {
        selected.push(rec.id);
        onChange(selected);
        searchInput.value = '';
        renderList('');
      } else {
        selected = rec.id;
        onChange(selected);
        close();
      }
    }

    if (field.config.allowMultiple) {
      const clearRow = document.createElement('div');
      clearRow.className = 'picker-clear-row';
      clearRow.innerHTML = `<button type="button" class="btn-link">Clear all</button>`;
      clearRow.querySelector('button').addEventListener('click', () => {
        selected = [];
        onChange(selected);
        renderList(searchInput.value);
      });
      popoverEl.appendChild(clearRow);
    }

    listEl.addEventListener('click', (e) => {
      const item = e.target.closest('.picker-item');
      if (!item) return;
      if (item.dataset.action === 'create') {
        createAndSelect(searchInput.value.trim());
        return;
      }
      const id = item.dataset.id;
      if (field.config.allowMultiple) {
        const idx = selected.indexOf(id);
        if (idx >= 0) selected.splice(idx, 1); else selected.push(id);
        onChange(selected);
        renderList(searchInput.value);
      } else {
        selected = id;
        onChange(selected);
        close();
      }
    });

    searchInput.addEventListener('input', () => renderList(searchInput.value));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const createRow = listEl.querySelector('.picker-create');
      if (createRow) { createRow.click(); return; }
      const onlyItem = listEl.querySelector('.picker-item');
      if (onlyItem && listEl.querySelectorAll('.picker-item').length === 1) onlyItem.click();
    });
    renderList('');
    searchInput.focus();

    outsideClickHandler = (e) => {
      if (popoverEl && !popoverEl.contains(e.target) && e.target !== anchorEl && !anchorEl.contains(e.target)) {
        close();
      }
    };
    document.addEventListener('mousedown', outsideClickHandler, true);
  }

  function positionNear(popover, anchor) {
    const rect = anchor.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    let top = rect.bottom + window.scrollY + 4;
    let left = rect.left + window.scrollX;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    if (rect.bottom + popRect.height > window.innerHeight - 8) {
      top = rect.top + window.scrollY - popRect.height - 4;
    }
    popover.style.top = `${Math.max(4, top)}px`;
    popover.style.left = `${Math.max(4, left)}px`;
  }

  return { open, close };
})();
