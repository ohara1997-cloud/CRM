import { getStore } from '@netlify/blobs';

const STORE_KEYS = ['tables', 'fields', 'records', 'reports', 'dashboards', 'meta'];
const EMPTY_DUMP = Object.fromEntries(STORE_KEYS.map((k) => [k, []]));

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json' },
  });
}

function isValidDump(d) {
  return !!d && typeof d === 'object' && STORE_KEYS.every((k) => Array.isArray(d[k]));
}

// Passcode check temporarily disabled while the Netlify env var issue is
// being sorted out — flip this to true (and re-enable the gate call in
// js/app.js's bootstrap()) to reinstate it.
const REQUIRE_PASSCODE = false;

export default async (req) => {
  const passcode = req.headers.get('x-app-passcode');
  const expected = process.env.APP_PASSCODE;
  if (REQUIRE_PASSCODE && (!expected || passcode !== expected)) {
    // TEMPORARY debug info to diagnose a passcode mismatch — never includes
    // the actual secret value, only lengths/booleans. Remove once resolved.
    return json({
      error: 'unauthorized',
      debug: {
        envVarIsSet: !!expected,
        envVarLength: expected ? expected.length : 0,
        receivedLength: passcode ? passcode.length : 0,
        matchesAfterTrim: !!expected && !!passcode && expected.trim() === passcode.trim(),
      },
    }, 401);
  }

  const store = getStore('crm-data');

  if (req.method === 'GET') {
    const result = await store.getWithMetadata('dump', { type: 'json', consistency: 'strong' });
    const data = result && isValidDump(result.data) ? result.data : EMPTY_DUMP;
    const etag = result && result.etag ? result.etag : null;
    return json({ data, etag });
  }

  if (req.method === 'PUT') {
    let body;
    try {
      body = await req.json();
    } catch (e) {
      return json({ error: 'invalid json' }, 400);
    }
    if (!body || !isValidDump(body.dump)) {
      return json({ error: 'invalid dump shape' }, 400);
    }

    const writeOptions = body.etag ? { onlyIfMatch: body.etag } : { onlyIfNew: true };
    let writeResult;
    try {
      writeResult = await store.setJSON('dump', body.dump, writeOptions);
    } catch (e) {
      return json({ error: 'write failed', message: String((e && e.message) || e) }, 500);
    }

    // Conditional writes report success via a `modified` flag on supporting SDK
    // versions; only treat an explicit `false` as a real conflict so an
    // unexpected/older return shape doesn't block every save.
    const conflicted = !!writeResult && writeResult.modified === false;
    if (conflicted) {
      return json({ error: 'conflict' }, 409);
    }

    const fresh = await store.getWithMetadata('dump', { type: 'json', consistency: 'strong' });
    return json({ ok: true, etag: fresh && fresh.etag ? fresh.etag : null });
  }

  return json({ error: 'method not allowed' }, 405);
};
