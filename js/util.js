// Small shared helpers used across UI modules. No dependencies.
const Util = (() => {
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(value, decimals) {
    const n = Number(value);
    if (!isFinite(n)) return '';
    return n.toLocaleString(undefined, { minimumFractionDigits: decimals || 0, maximumFractionDigits: decimals || 0 });
  }

  function formatCurrency(value, symbol, decimals) {
    const n = Number(value) || 0;
    return `${symbol || '$'}${formatNumber(n, decimals !== undefined ? decimals : 2)}`;
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr + 'T00:00:00');
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function truncate(str, maxLen) {
    if (str === null || str === undefined) return '';
    const s = String(str);
    return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  return { escapeHtml, formatNumber, formatCurrency, formatDate, truncate, todayIso };
})();
