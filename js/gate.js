// Simple shared-passcode gate. Not real auth/accounts — just a lock on the
// door so the app isn't wide open to anyone who finds the URL. The passcode
// is checked server-side by the store function; this module never trusts a
// client-side comparison.
const Gate = (() => {
  const ENDPOINT = '/.netlify/functions/store';
  const STORAGE_KEY = 'crm_passcode';
  let overlayEl = null;
  let pendingResolve = null;

  // Returns { ok, reason } — `reason` lets the UI tell "wrong passcode" apart
  // from "the server/function itself isn't working", which otherwise look
  // identical to a user (and were previously shown with the same message).
  async function verify(passcode) {
    let res;
    try {
      res = await fetch(ENDPOINT, { headers: { 'x-app-passcode': passcode || '' } });
    } catch (e) {
      return { ok: false, reason: 'network' };
    }
    if (res.status === 401) {
      // TEMPORARY: surface the function's safe debug info (lengths/booleans
      // only, never the real secret) in the console to diagnose a mismatch.
      try {
        const body = await res.json();
        if (body.debug) console.log('[Gate] passcode check debug info:', body.debug);
      } catch (e) { /* ignore */ }
      return { ok: false, reason: 'wrong-passcode' };
    }
    if (!res.ok) return { ok: false, reason: `server-error-${res.status}` };
    return { ok: true };
  }

  function showOverlay(message) {
    if (overlayEl) {
      if (message) document.getElementById('gate-error').textContent = message;
      return;
    }
    overlayEl = document.createElement('div');
    overlayEl.className = 'confirm-overlay gate-overlay';
    overlayEl.innerHTML = `
      <div class="confirm-dialog gate-dialog">
        <h2>Dealbook</h2>
        <p>Enter the shared passcode to continue.</p>
        <input type="password" id="gate-passcode-input" class="gate-input" placeholder="Passcode" autocomplete="off">
        <div class="gate-error" id="gate-error"></div>
        <div class="confirm-actions">
          <button class="btn-primary" id="gate-submit">Continue</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlayEl);

    const input = document.getElementById('gate-passcode-input');
    const errorEl = document.getElementById('gate-error');
    if (message) errorEl.textContent = message;

    const submit = async () => {
      const value = input.value;
      errorEl.textContent = 'Checking…';
      const { ok, reason } = await verify(value);
      if (ok) {
        localStorage.setItem(STORAGE_KEY, value);
        overlayEl.remove();
        overlayEl = null;
        if (pendingResolve) { const r = pendingResolve; pendingResolve = null; r(); }
      } else if (reason === 'wrong-passcode') {
        errorEl.textContent = 'Incorrect passcode. Try again.';
        input.value = '';
        input.focus();
      } else if (reason === 'network') {
        errorEl.textContent = "Couldn't reach the server — check your internet connection and try again.";
      } else {
        errorEl.textContent = `Server error (${reason}) — the app may not be deployed correctly. Check the Netlify Functions tab.`;
      }
    };
    document.getElementById('gate-submit').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    input.focus();
  }

  function ensurePasscode() {
    return new Promise((resolve) => {
      pendingResolve = resolve;
      (async () => {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const { ok, reason } = await verify(stored);
          if (ok) { pendingResolve = null; resolve(); return; }
          if (reason === 'wrong-passcode') localStorage.removeItem(STORAGE_KEY);
          // network/server-error: keep the stored passcode (it may still be
          // correct) and just let the user retry once the server's reachable.
        }
        showOverlay();
      })();
    });
  }

  function forceReauth() {
    localStorage.removeItem(STORAGE_KEY);
    return new Promise((resolve) => {
      pendingResolve = resolve;
      showOverlay('Session expired — please re-enter the passcode.');
    });
  }

  return { ensurePasscode, forceReauth };
})();
