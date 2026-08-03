// Default sample data, inserted once on first run. Everything here is just
// normal data created through Schema/Records — fully editable/deletable by
// the user afterwards. isSeed is informational only, never checked to block edits.
const Seed = (() => {
  async function isSeeded() {
    const meta = await DB.get('meta', 'seeded');
    return !!(meta && meta.value);
  }

  async function run() {
    // Atomically claims the "seeded" flag so that if two devices load a
    // brand-new (never-seeded) deployment at nearly the same time, only ONE
    // of them actually runs the many create* calls below — the other sees
    // claimOnce return false and bails out immediately, instead of both
    // racing through the whole sequence and leaving duplicate tables/records.
    const shouldSeed = await DB.claimOnce('meta', 'seeded');
    if (!shouldSeed) return;

    // --- Companies ---
    const companies = await Schema.createTable({ name: 'Companies', pluralLabel: 'Companies', singularLabel: 'Company', icon: 'building' });
    await Schema.updateTable(companies.id, { isSeed: true });
    const compName = await Schema.createField(companies.id, { name: 'Name', type: 'text' });
    const compWebsite = await Schema.createField(companies.id, { name: 'Website', type: 'text' });
    const compIndustry = await Schema.createField(companies.id, { name: 'Industry', type: 'select', config: { options: [
      { id: DB.genId('opt'), label: 'Technology', color: '#60a5fa' },
      { id: DB.genId('opt'), label: 'Finance', color: '#34d399' },
      { id: DB.genId('opt'), label: 'Healthcare', color: '#f472b6' },
      { id: DB.genId('opt'), label: 'Retail', color: '#fbbf24' },
      { id: DB.genId('opt'), label: 'Other', color: '#94a3b8' },
    ] } });
    const compNotes = await Schema.createField(companies.id, { name: 'Notes', type: 'longtext' });
    await Schema.updateTable(companies.id, { primaryFieldId: compName.id });

    const industryOpts = compIndustry.config.options;
    const companyData = [
      { name: 'Acme Corp', website: 'acme.com', industry: industryOpts[0].id },
      { name: 'Globex Holdings', website: 'globex.com', industry: industryOpts[1].id },
      { name: 'Initech', website: 'initech.com', industry: industryOpts[0].id },
    ];
    const companyRecords = [];
    for (const c of companyData) {
      const rec = await Records.createRecord(companies.id, {
        [compName.id]: c.name,
        [compWebsite.id]: c.website,
        [compIndustry.id]: c.industry,
        [compNotes.id]: '',
      });
      companyRecords.push(rec);
    }

    // --- Contacts ---
    const contacts = await Schema.createTable({ name: 'Contacts', pluralLabel: 'Contacts', singularLabel: 'Contact', icon: 'user' });
    await Schema.updateTable(contacts.id, { isSeed: true });
    const contName = await Schema.createField(contacts.id, { name: 'Full Name', type: 'text' });
    const contEmail = await Schema.createField(contacts.id, { name: 'Email', type: 'text' });
    const contPhone = await Schema.createField(contacts.id, { name: 'Phone', type: 'text' });
    const contCompany = await Schema.createField(contacts.id, { name: 'Company', type: 'relation', config: { relatedTableId: companies.id, allowMultiple: false } });
    const contNotes = await Schema.createField(contacts.id, { name: 'Notes', type: 'longtext' });
    await Schema.updateTable(contacts.id, { primaryFieldId: contName.id });

    const contactData = [
      { name: 'Jane Doe', email: 'jane@acme.com', phone: '555-0101', company: companyRecords[0].id },
      { name: 'John Smith', email: 'john@acme.com', phone: '555-0102', company: companyRecords[0].id },
      { name: 'Maria Garcia', email: 'maria@globex.com', phone: '555-0201', company: companyRecords[1].id },
      { name: 'Tom Lee', email: 'tom@initech.com', phone: '555-0301', company: companyRecords[2].id },
      { name: 'Priya Patel', email: 'priya@initech.com', phone: '555-0302', company: companyRecords[2].id },
    ];
    const contactRecords = [];
    for (const c of contactData) {
      const rec = await Records.createRecord(contacts.id, {
        [contName.id]: c.name,
        [contEmail.id]: c.email,
        [contPhone.id]: c.phone,
        [contCompany.id]: c.company,
        [contNotes.id]: '',
      });
      contactRecords.push(rec);
    }

    // --- Deals ---
    const deals = await Schema.createTable({ name: 'Deals', pluralLabel: 'Deals', singularLabel: 'Deal', icon: 'briefcase' });
    await Schema.updateTable(deals.id, { isSeed: true });
    const dealName = await Schema.createField(deals.id, { name: 'Deal Name', type: 'text' });
    const dealStage = await Schema.createField(deals.id, { name: 'Stage', type: 'select', config: { options: [
      { id: DB.genId('opt'), label: 'Lead', color: '#94a3b8' },
      { id: DB.genId('opt'), label: 'Qualified', color: '#60a5fa' },
      { id: DB.genId('opt'), label: 'Proposal', color: '#fbbf24' },
      { id: DB.genId('opt'), label: 'Won', color: '#34d399' },
      { id: DB.genId('opt'), label: 'Lost', color: '#f87171' },
    ] } });
    const dealValue = await Schema.createField(deals.id, { name: 'Value', type: 'currency', config: { currencySymbol: '$', decimals: 0 } });
    const dealCloseDate = await Schema.createField(deals.id, { name: 'Close Date', type: 'date' });
    const dealCompany = await Schema.createField(deals.id, { name: 'Company', type: 'relation', config: { relatedTableId: companies.id, allowMultiple: false } });
    const dealContacts = await Schema.createField(deals.id, { name: 'Contacts', type: 'relation', config: { relatedTableId: contacts.id, allowMultiple: true } });
    const dealOwner = await Schema.createField(deals.id, { name: 'Owner', type: 'text' });
    const dealNotes = await Schema.createField(deals.id, { name: 'Notes', type: 'longtext' });
    await Schema.updateTable(deals.id, { primaryFieldId: dealName.id });

    const stageOpts = dealStage.config.options;
    const today = new Date();
    const isoOffset = (days) => {
      const d = new Date(today);
      d.setDate(d.getDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const dealData = [
      { name: 'Acme Renewal', stage: stageOpts[2].id, value: 45000, close: isoOffset(30), company: companyRecords[0].id, contacts: [contactRecords[0].id, contactRecords[1].id], owner: 'Alex Chen' },
      { name: 'Globex Expansion', stage: stageOpts[1].id, value: 120000, close: isoOffset(60), company: companyRecords[1].id, contacts: [contactRecords[2].id], owner: 'Sam Rivera' },
      { name: 'Initech New Logo', stage: stageOpts[0].id, value: 30000, close: isoOffset(90), company: companyRecords[2].id, contacts: [contactRecords[3].id, contactRecords[4].id], owner: 'Alex Chen' },
      { name: 'Acme Support Add-on', stage: stageOpts[3].id, value: 15000, close: isoOffset(-10), company: companyRecords[0].id, contacts: [contactRecords[0].id], owner: 'Sam Rivera' },
      { name: 'Globex Pilot', stage: stageOpts[4].id, value: 20000, close: isoOffset(-20), company: companyRecords[1].id, contacts: [contactRecords[2].id], owner: 'Alex Chen' },
      { name: 'Initech Upsell', stage: stageOpts[2].id, value: 60000, close: isoOffset(15), company: companyRecords[2].id, contacts: [contactRecords[3].id], owner: 'Sam Rivera' },
    ];
    for (const d of dealData) {
      await Records.createRecord(deals.id, {
        [dealName.id]: d.name,
        [dealStage.id]: d.stage,
        [dealValue.id]: d.value,
        [dealCloseDate.id]: d.close,
        [dealCompany.id]: d.company,
        [dealContacts.id]: d.contacts,
        [dealOwner.id]: d.owner,
        [dealNotes.id]: '',
      });
    }

    // --- Default report ---
    const report = {
      id: DB.genId('rpt'),
      name: 'Deals by Stage',
      tableId: deals.id,
      chartType: 'bar',
      groupByFieldId: dealStage.id,
      aggregation: { type: 'count' },
      filters: [],
      sortOrder: 0,
      createdAt: Date.now(),
    };
    await DB.put('reports', report);

    // --- Default dashboard ---
    const wonOrLost = [stageOpts[3].id, stageOpts[4].id];
    const dashboard = {
      id: DB.genId('dash'),
      name: 'Pipeline Overview',
      sortOrder: 0,
      createdAt: Date.now(),
      widgets: [
        {
          id: DB.genId('w'), type: 'kpi', size: 'small',
          kpi: { tableId: deals.id, aggregation: { type: 'count' }, filters: [{ fieldId: dealStage.id, op: 'not_in', value: wonOrLost }], label: 'Open Deals' },
        },
        {
          id: DB.genId('w'), type: 'kpi', size: 'small',
          kpi: { tableId: deals.id, aggregation: { type: 'sum', fieldId: dealValue.id }, filters: [{ fieldId: dealStage.id, op: 'not_in', value: wonOrLost }], label: 'Pipeline Value', isCurrency: true, currencySymbol: '$', decimals: 0 },
        },
        { id: DB.genId('w'), type: 'report', size: 'large', reportId: report.id },
      ],
    };
    await DB.put('dashboards', dashboard);
  }

  return { run, isSeeded };
})();
