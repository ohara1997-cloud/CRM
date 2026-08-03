// Shared network data layer: the whole dataset lives as one JSON document on
// the server (behind a Netlify Function backed by Netlify Blobs), so every
// laptop pointed at the same deployment sees the same live data. Internals
// are a fetch+cache+retry layer, but the public API matches the old
// IndexedDB-backed version exactly, so no other module needs to change.
const DB = (() => {
  const ENDPOINT = '/.netlify/functions/store';
  const STORE_NAMES = ['tables', 'fields', 'records', 'reports', 'dashboards', 'meta'];
  const READ_TTL_MS = 3000;
  const MAX_WRITE_RETRIES = 3;

  let cache = null; // { tables: [...], fields: [...], ... }
  let cacheEtag = null;
  let cacheFetchedAt = 0;
  let inFlight = null;

  function passcodeHeaders() {
    return { 'x-app-passcode': localStorage.getItem('crm_passcode') || '' };
  }

  function idKeyFor(storeName) {
    return storeName === 'meta' ? 'key' : 'id';
  }

  async function handleAuthFailure() {
    if (typeof App !== 'undefined' && App.showToast) {
      App.showToast('Session expired — please re-enter the passcode, then try again.');
    }
    if (typeof Gate !== 'undefined' && Gate.forceReauth) {
      await Gate.forceReauth();
    }
    throw new Error('Not authorized — please re-enter the passcode.');
  }

  async function fetchDump({ force } = {}) {
    if (!force && cache && Date.now() - cacheFetchedAt < READ_TTL_MS) {
      return cache;
    }
    if (!force && inFlight) {
      return inFlight;
    }

    inFlight = (async () => {
      const res = await fetch(ENDPOINT, { headers: passcodeHeaders() });
      if (res.status === 401) return handleAuthFailure();
      if (!res.ok) throw new Error(`Failed to load data (${res.status})`);
      const { data, etag } = await res.json();
      cache = data;
      cacheEtag = etag;
      cacheFetchedAt = Date.now();
      return cache;
    })();

    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  }

  async function putDumpToServer(draft, etag) {
    const res = await fetch(ENDPOINT, {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, passcodeHeaders()),
      body: JSON.stringify({ dump: draft, etag }),
    });
    if (res.status === 401) return handleAuthFailure();
    if (res.status === 409) return { ok: false, conflict: true };
    if (!res.ok) throw new Error(`Failed to save data (${res.status})`);
    const body = await res.json();
    return { ok: true, etag: body.etag };
  }

  async function mutate(fn) {
    for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt++) {
      const fresh = await fetchDump({ force: true });
      const draft = JSON.parse(JSON.stringify(fresh));
      const result = fn(draft);
      const writeResult = await putDumpToServer(draft, cacheEtag);
      if (writeResult.ok) {
        cache = draft;
        cacheEtag = writeResult.etag;
        cacheFetchedAt = Date.now();
        return result;
      }
      // conflict: someone else saved in between — loop and retry against latest state
    }
    throw new Error('Could not save — too many people editing at once. Please try again.');
  }

  function upsert(list, value, storeName) {
    const key = idKeyFor(storeName);
    const idx = list.findIndex((item) => item[key] === value[key]);
    if (idx >= 0) list[idx] = value;
    else list.push(value);
  }

  async function open() {
    await fetchDump({ force: false });
  }

  async function get(storeName, key) {
    const dump = await fetchDump({ force: false });
    const idKey = idKeyFor(storeName);
    return dump[storeName].find((item) => item[idKey] === key);
  }

  async function getAll(storeName) {
    const dump = await fetchDump({ force: false });
    return dump[storeName].slice();
  }

  async function getAllByIndex(storeName, indexName, query) {
    const dump = await fetchDump({ force: false });
    return dump[storeName].filter((item) => item.tableId === query).slice();
  }

  async function put(storeName, value) {
    return mutate((draft) => {
      upsert(draft[storeName], value, storeName);
      return value;
    });
  }

  async function bulkPut(storeName, values) {
    return mutate((draft) => {
      values.forEach((v) => upsert(draft[storeName], v, storeName));
    });
  }

  async function remove(storeName, key) {
    return mutate((draft) => {
      const idKey = idKeyFor(storeName);
      draft[storeName] = draft[storeName].filter((item) => item[idKey] !== key);
    });
  }

  async function clearAll(storeNames) {
    return mutate((draft) => {
      storeNames.forEach((name) => { draft[name] = []; });
    });
  }

  // Atomically flips a boolean flag from unset/false to true, e.g. a
  // first-run "seeded" marker. Returns true only for the ONE caller that
  // actually flipped it — every other concurrent caller (e.g. two laptops
  // loading a brand-new deployment at nearly the same moment) gets false and
  // should skip whatever one-time action the flag guards. Safe because the
  // check-and-set happens inside mutate()'s fetch-fresh-then-conditional-write
  // cycle, which is retried against the latest server state on conflict.
  async function claimOnce(storeName, key) {
    let claimed = false;
    await mutate((draft) => {
      const idKey = idKeyFor(storeName);
      const existing = draft[storeName].find((item) => item[idKey] === key);
      if (existing && existing.value) { claimed = false; return; }
      claimed = true;
      if (existing) existing.value = true;
      else draft[storeName].push({ [idKey]: key, value: true });
    });
    return claimed;
  }

  function genId(prefix) {
    const rand = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/-/g, '').slice(0, 12);
    return `${prefix}_${rand}`;
  }

  return { open, get, getAll, getAllByIndex, put, bulkPut, remove, clearAll, claimOnce, genId, STORE_NAMES };
})();
