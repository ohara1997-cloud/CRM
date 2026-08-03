// Router, sidebar, bootstrap, toasts, confirm dialog.
const App = (() => {
  let current = { view: null, params: {} };

  // Passcode gate temporarily disabled while the Netlify env var issue is
  // being sorted out — flip this to true (and re-enable the check in
  // netlify/functions/store.mjs) to reinstate it.
  const PASSCODE_GATE_ENABLED = false;

  async function bootstrap() {
    if (PASSCODE_GATE_ENABLED) await Gate.ensurePasscode();
    await DB.open();
    await Seed.run();
    await refreshSidebar();
    await navigateToFirstAvailable();
  }

  async function navigateToFirstAvailable() {
    const dashboards = await Dashboards.getDashboards();
    if (dashboards.length) { navigate('dashboard', { dashboardId: dashboards[0].id }); return; }
    const tables = await Schema.getTables();
    if (tables.length) { navigate('table', { tableId: tables[0].id }); return; }
    navigate('manage-tables', {});
  }

  async function reloadAfterImport() {
    await refreshSidebar();
    await navigateToFirstAvailable();
  }

  function navigate(view, params) {
    current = { view, params: params || {} };
    renderCurrent();
    highlightSidebar();
  }

  async function renderCurrent() {
    const container = document.getElementById('main-content');
    const { view, params } = current;
    if (view === 'table') return Grid.render(container, params.tableId);
    if (view === 'manage-fields') return ManageFields.render(container, params.tableId);
    if (view === 'manage-tables') return ManageTables.render(container);
    if (view === 'reports-list') return Reports.renderList(container);
    if (view === 'report-builder') return Reports.render(container, params.reportId);
    if (view === 'dashboard') return Dashboards.render(container, params.dashboardId);
    if (view === 'export-import') return ExportImport.render(container);
    container.innerHTML = `<div class="empty-state">Nothing to show.</div>`;
  }

  async function refreshSidebar() {
    const sidebar = document.getElementById('sidebar-nav');
    const [dashboards, tables, reports] = await Promise.all([Dashboards.getDashboards(), Schema.getTables(), Reports.getReports()]);

    sidebar.innerHTML = `
      <div class="sidebar-section">
        <div class="sidebar-section-header">Dashboards</div>
        ${dashboards.map((d) => `<a href="#" class="nav-link" data-view="dashboard" data-id="${d.id}">${Util.escapeHtml(d.name)}</a>`).join('')}
        <a href="#" class="nav-link nav-link-add" id="sb-new-dashboard">+ New Dashboard</a>
      </div>
      <div class="sidebar-section">
        <div class="sidebar-section-header">Tables</div>
        ${tables.map((t) => `<a href="#" class="nav-link" data-view="table" data-id="${t.id}">${Util.escapeHtml(t.pluralLabel)}</a>`).join('')}
        <a href="#" class="nav-link nav-link-add" data-view="manage-tables">+ New Table</a>
      </div>
      <div class="sidebar-section">
        <div class="sidebar-section-header">Reports</div>
        ${reports.map((r) => `<a href="#" class="nav-link" data-view="report-builder" data-id="${r.id}">${Util.escapeHtml(r.name)}</a>`).join('')}
        <a href="#" class="nav-link nav-link-add" data-view="reports-list">View all reports</a>
      </div>
    `;

    sidebar.querySelectorAll('.nav-link[data-view]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const view = link.dataset.view;
        const id = link.dataset.id;
        if (view === 'table') navigate('table', { tableId: id });
        else if (view === 'dashboard') navigate('dashboard', { dashboardId: id });
        else if (view === 'report-builder') navigate('report-builder', { reportId: id });
        else navigate(view, {});
      });
    });
    sidebar.querySelector('#sb-new-dashboard').addEventListener('click', async (e) => {
      e.preventDefault();
      const dashboard = await Dashboards.createDashboard('New Dashboard');
      await refreshSidebar();
      navigate('dashboard', { dashboardId: dashboard.id });
    });

    highlightSidebar();
  }

  function highlightSidebar() {
    const sidebar = document.getElementById('sidebar-nav');
    if (!sidebar) return;
    sidebar.querySelectorAll('.nav-link[data-view]').forEach((link) => {
      const isActive = link.dataset.view === current.view &&
        (link.dataset.id === current.params.tableId || link.dataset.id === current.params.dashboardId || link.dataset.id === current.params.reportId);
      link.classList.toggle('active', isActive);
    });
  }

  function showToast(message) {
    const toastEl = document.getElementById('toast');
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function confirmAction(message, onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog">
        <p>${Util.escapeHtml(message)}</p>
        <div class="confirm-actions">
          <button class="btn-secondary" id="confirm-cancel">Cancel</button>
          <button class="btn-danger" id="confirm-ok">Confirm</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector('#confirm-cancel').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('#confirm-ok').addEventListener('click', async () => {
      overlay.remove();
      await onConfirm();
    });
  }

  document.addEventListener('DOMContentLoaded', bootstrap);

  return { navigate, refreshSidebar, showToast, confirmAction, reloadAfterImport, navigateToFirstAvailable };
})();
