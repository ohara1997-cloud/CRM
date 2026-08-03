// Full JSON backup export/import and per-table CSV export.
const ExportImport = (() => {
  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function exportAllJson() {
    const dump = {};
    for (const storeName of DB.STORE_NAMES) {
      dump[storeName] = await DB.getAll(storeName);
    }
    dump.__exportedAt = new Date().toISOString();
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadFile(`crm-backup-${dateStr}.json`, JSON.stringify(dump, null, 2), 'application/json');
    App.showToast('Backup exported.');
  }

  function validateDump(dump) {
    if (!dump || typeof dump !== 'object') return false;
    return DB.STORE_NAMES.every((name) => Array.isArray(dump[name]));
  }

  async function importAllJson(file) {
    const text = await file.text();
    let dump;
    try {
      dump = JSON.parse(text);
    } catch (e) {
      App.showToast('That file is not valid JSON.');
      return false;
    }
    if (!validateDump(dump)) {
      App.showToast('That file doesn\'t look like a CRM backup — import cancelled.');
      return false;
    }
    await DB.clearAll(DB.STORE_NAMES);
    for (const storeName of DB.STORE_NAMES) {
      if (dump[storeName].length) await DB.bulkPut(storeName, dump[storeName]);
    }
    App.showToast('Backup imported.');
    return true;
  }

  function csvEscape(value) {
    const s = String(value === undefined || value === null ? '' : value);
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  async function exportTableCsv(tableId) {
    const table = await Schema.getTable(tableId);
    const fields = await Schema.getFields(tableId);
    const records = await Records.getRecordsForTable(tableId);

    const header = fields.map((f) => csvEscape(f.name)).join(',');
    const rows = [];
    for (const r of records) {
      const cells = [];
      for (const f of fields) {
        const raw = r.values[f.id];
        if (f.type === 'relation') {
          const resolved = await Records.resolveRelation(f, raw);
          if (f.config.allowMultiple) {
            cells.push(csvEscape((resolved || []).map((x) => x.label).join('; ')));
          } else {
            cells.push(csvEscape(resolved ? resolved.label : ''));
          }
        } else {
          const impl = FieldTypes.registry[f.type];
          cells.push(csvEscape(impl.formatCsv(f, raw)));
        }
      }
      rows.push(cells.join(','));
    }
    const csv = [header, ...rows].join('\n');
    downloadFile(`${table.pluralLabel.toLowerCase().replace(/\s+/g, '-')}.csv`, csv, 'text/csv');
  }

  async function render(container) {
    container.innerHTML = `
      <div class="view-header"><h2>Export / Import</h2></div>
      <div class="field-form">
        <h3>Backup</h3>
        <p>Export everything in this app (all tables, fields, records, reports, and dashboards) to a single JSON file you can keep as a backup or move to another browser.</p>
        <button class="btn-primary" id="ei-export">Export All Data (JSON)</button>
      </div>
      <div class="field-form field-form-danger">
        <h3>Restore</h3>
        <p>Importing a backup <strong>replaces all current data</strong> in this app. This can't be undone.</p>
        <input type="file" id="ei-import-file" accept="application/json">
        <button class="btn-danger" id="ei-import">Import & Replace All Data</button>
      </div>
    `;
    container.querySelector('#ei-export').addEventListener('click', exportAllJson);
    container.querySelector('#ei-import').addEventListener('click', () => {
      const fileInput = container.querySelector('#ei-import-file');
      const file = fileInput.files[0];
      if (!file) { App.showToast('Choose a backup file first.'); return; }
      App.confirmAction('This will permanently replace all current data with the contents of this file. Continue?', async () => {
        const ok = await importAllJson(file);
        if (ok) {
          await App.reloadAfterImport();
        }
      });
    });
  }

  return { exportAllJson, importAllJson, exportTableCsv, render };
})();
