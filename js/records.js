// Record CRUD and relation resolution.
const Records = (() => {
  async function getRecordsForTable(tableId) {
    const records = await DB.getAllByIndex('records', 'by_table', tableId);
    return records.sort((a, b) => a.createdAt - b.createdAt);
  }

  async function getRecord(recordId) {
    return DB.get('records', recordId);
  }

  async function createRecord(tableId, values) {
    const id = DB.genId('rec');
    const record = {
      id,
      tableId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      values: values || {},
    };
    await DB.put('records', record);
    return record;
  }

  async function updateRecord(recordId, values) {
    const record = await DB.get('records', recordId);
    if (!record) throw new Error('Record not found');
    record.values = Object.assign({}, record.values, values);
    record.updatedAt = Date.now();
    await DB.put('records', record);
    return record;
  }

  async function deleteRecord(recordId) {
    await DB.remove('records', recordId);
  }

  // Resolve a table's display title for a record, falling back gracefully
  // if primaryFieldId is stale or the record itself no longer exists.
  async function getRecordLabel(tableId, record) {
    if (!record) return '(deleted record)';
    const table = await Schema.getTable(tableId);
    if (!table) return '(deleted record)';
    let field = table.primaryFieldId ? await Schema.getField(table.primaryFieldId) : null;
    if (!field) {
      const fields = await Schema.getFields(tableId);
      field = fields[0] || null;
    }
    if (!field) return '(untitled record)';
    const raw = record.values[field.id];
    if (field.type === 'select') {
      const opt = (field.config.options || []).find((o) => o.id === raw);
      return opt ? opt.label : (raw ? '(removed option)' : '(untitled)');
    }
    if (raw === undefined || raw === null || raw === '') return '(untitled)';
    return String(raw);
  }

  async function resolveRelation(field, value) {
    if (!field || field.type !== 'relation') return null;
    const targetTable = await Schema.getTable(field.config.relatedTableId);
    if (!targetTable) return field.config.allowMultiple ? [] : null;

    if (field.config.allowMultiple) {
      const ids = Array.isArray(value) ? value : [];
      const results = await Promise.all(ids.map(async (id) => {
        const rec = await DB.get('records', id);
        const label = rec ? await getRecordLabel(targetTable.id, rec) : '(deleted record)';
        return { id, label, exists: !!rec };
      }));
      return results;
    } else {
      if (!value) return null;
      const rec = await DB.get('records', value);
      const label = rec ? await getRecordLabel(targetTable.id, rec) : '(deleted record)';
      return { id: value, label, exists: !!rec };
    }
  }

  return { getRecordsForTable, getRecord, createRecord, updateRecord, deleteRecord, getRecordLabel, resolveRelation };
})();
