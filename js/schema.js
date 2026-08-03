// Table and field definition CRUD. No DOM here — pure data access on top of db.js.
const Schema = (() => {
  async function getTables() {
    const tables = await DB.getAll('tables');
    return tables.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async function getTable(tableId) {
    return DB.get('tables', tableId);
  }

  async function createTable({ name, pluralLabel, singularLabel, icon }) {
    const tables = await getTables();
    const id = DB.genId('tbl');
    const table = {
      id,
      name,
      pluralLabel: pluralLabel || name,
      singularLabel: singularLabel || name,
      icon: icon || 'table',
      sortOrder: tables.length ? Math.max(...tables.map((t) => t.sortOrder)) + 1 : 0,
      primaryFieldId: null,
      createdAt: Date.now(),
      isSeed: false,
    };
    await DB.put('tables', table);
    return table;
  }

  async function updateTable(tableId, changes) {
    const table = await DB.get('tables', tableId);
    if (!table) throw new Error('Table not found');
    Object.assign(table, changes);
    await DB.put('tables', table);
    return table;
  }

  async function deleteTable(tableId) {
    const fields = await getFields(tableId);
    await Promise.all(fields.map((f) => DB.remove('fields', f.id)));
    const records = await DB.getAllByIndex('records', 'by_table', tableId);
    await Promise.all(records.map((r) => DB.remove('records', r.id)));
    const reports = await DB.getAll('reports');
    await Promise.all(reports.filter((r) => r.tableId === tableId).map((r) => DB.remove('reports', r.id)));
    await DB.remove('tables', tableId);
  }

  async function swapTableOrder(tableIdA, tableIdB) {
    const [a, b] = await Promise.all([DB.get('tables', tableIdA), DB.get('tables', tableIdB)]);
    if (!a || !b) return;
    const tmp = a.sortOrder;
    a.sortOrder = b.sortOrder;
    b.sortOrder = tmp;
    await Promise.all([DB.put('tables', a), DB.put('tables', b)]);
  }

  async function getFields(tableId) {
    const fields = await DB.getAllByIndex('fields', 'by_table', tableId);
    return fields.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async function getField(fieldId) {
    return DB.get('fields', fieldId);
  }

  async function createField(tableId, { name, type, required, defaultValue, config }) {
    const fields = await getFields(tableId);
    const id = DB.genId('fld');
    const field = {
      id,
      tableId,
      name,
      type,
      sortOrder: fields.length ? Math.max(...fields.map((f) => f.sortOrder)) + 1 : 0,
      required: !!required,
      defaultValue: defaultValue !== undefined ? defaultValue : null,
      config: config || {},
    };
    await DB.put('fields', field);

    const table = await DB.get('tables', tableId);
    if (table && !table.primaryFieldId) {
      table.primaryFieldId = id;
      await DB.put('tables', table);
    }
    return field;
  }

  async function updateField(fieldId, changes) {
    const field = await DB.get('fields', fieldId);
    if (!field) throw new Error('Field not found');
    Object.assign(field, changes);
    await DB.put('fields', field);
    return field;
  }

  async function deleteField(fieldId) {
    const field = await DB.get('fields', fieldId);
    if (!field) return;
    await DB.remove('fields', fieldId);

    const table = await DB.get('tables', field.tableId);
    if (table && table.primaryFieldId === fieldId) {
      const remaining = await getFields(field.tableId);
      table.primaryFieldId = remaining.length ? remaining[0].id : null;
      await DB.put('tables', table);
    }
  }

  async function swapFieldOrder(fieldIdA, fieldIdB) {
    const [a, b] = await Promise.all([DB.get('fields', fieldIdA), DB.get('fields', fieldIdB)]);
    if (!a || !b) return;
    const tmp = a.sortOrder;
    a.sortOrder = b.sortOrder;
    b.sortOrder = tmp;
    await Promise.all([DB.put('fields', a), DB.put('fields', b)]);
  }

  // Applies an arbitrary new order (e.g. from a drag-and-drop reorder) in one
  // batched write, rather than one put per moved field.
  async function reorderFields(tableId, orderedFieldIds) {
    const fields = await getFields(tableId);
    const byId = new Map(fields.map((f) => [f.id, f]));
    const updated = orderedFieldIds
      .map((id, i) => {
        const field = byId.get(id);
        if (!field) return null;
        field.sortOrder = i;
        return field;
      })
      .filter(Boolean);
    await DB.bulkPut('fields', updated);
  }

  async function countRecordsUsingField(fieldId) {
    const field = await DB.get('fields', fieldId);
    if (!field) return 0;
    const records = await DB.getAllByIndex('records', 'by_table', field.tableId);
    return records.filter((r) => {
      const v = r.values[fieldId];
      return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
    }).length;
  }

  return {
    getTables, getTable, createTable, updateTable, deleteTable, swapTableOrder,
    getFields, getField, createField, updateField, deleteField, swapFieldOrder, reorderFields,
    countRecordsUsingField,
  };
})();
