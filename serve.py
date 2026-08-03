import http.server
import os
import functools
import json
import threading

# Dev-only local server: serves the static app AND mocks the
# /.netlify/functions/store endpoint (Netlify Function + Blobs) so the whole
# app can be exercised in a browser before anything is actually deployed.
# Not used by the deployed Netlify site — Netlify runs the real
# netlify/functions/store.mjs function instead of this file.

MOCK_PASSCODE = 'test1234'
# Mirrors REQUIRE_PASSCODE in netlify/functions/store.mjs — keep in sync.
REQUIRE_PASSCODE = False
DATA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mock-data.json')
EMPTY_DUMP = {'tables': [], 'fields': [], 'records': [], 'reports': [], 'dashboards': [], 'meta': []}
_lock = threading.Lock()


def _load():
    if not os.path.exists(DATA_FILE):
        return {'etag': None, 'dump': EMPTY_DUMP}
    with open(DATA_FILE, 'r') as f:
        return json.load(f)


def _save(state):
    with open(DATA_FILE, 'w') as f:
        json.dump(state, f)


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        super().end_headers()

    def _json_response(self, status, body):
        payload = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _check_passcode(self):
        if not REQUIRE_PASSCODE:
            return True
        passcode = self.headers.get('x-app-passcode')
        if passcode != MOCK_PASSCODE:
            self._json_response(401, {'error': 'unauthorized', 'debug': {
                'envVarIsSet': True,
                'envVarLength': len(MOCK_PASSCODE),
                'receivedLength': len(passcode) if passcode else 0,
                'matchesAfterTrim': bool(passcode) and MOCK_PASSCODE.strip() == passcode.strip(),
            }})
            return False
        return True

    def do_GET(self):
        if self.path == '/.netlify/functions/store':
            if not self._check_passcode():
                return
            with _lock:
                state = _load()
            self._json_response(200, {'data': state['dump'], 'etag': state['etag']})
            return
        super().do_GET()

    def do_PUT(self):
        if self.path == '/.netlify/functions/store':
            if not self._check_passcode():
                return
            length = int(self.headers.get('Content-Length', 0))
            body = json.loads(self.rfile.read(length) or b'{}')
            dump = body.get('dump')
            etag = body.get('etag')
            if not isinstance(dump, dict) or not all(isinstance(dump.get(k), list) for k in EMPTY_DUMP):
                self._json_response(400, {'error': 'invalid dump shape'})
                return
            with _lock:
                state = _load()
                if state['etag'] != etag:
                    self._json_response(409, {'error': 'conflict'})
                    return
                new_etag = f'v{int((state["etag"] or "v0")[1:]) + 1}'
                state = {'etag': new_etag, 'dump': dump}
                _save(state)
            self._json_response(200, {'ok': True, 'etag': new_etag})
            return
        self._json_response(404, {'error': 'not found'})


if __name__ == '__main__':
    directory = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(NoCacheHandler, directory=directory)
    http.server.test(HandlerClass=handler, port=8743)
