const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { AxiosError, AxiosHeaders } = require('axios');
const root = path.resolve(__dirname, '../apps/web/src');
const cache = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (cache.has(filename)) return cache.get(filename).exports;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const nativeRequire = mod.require.bind(mod);
  mod.require = name => name.startsWith('.') ? load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts'))) : nativeRequire(name);
  cache.set(filename, mod);
  const source = fs.readFileSync(filename, 'utf8').replace("import.meta.env.VITE_API_URL", "undefined");
  mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
  return mod.exports;
}
const storage = new Map();
const remembered = new Map();
global.localStorage = { getItem: key => remembered.get(key) ?? null, setItem: (key, value) => remembered.set(key, value), removeItem: key => remembered.delete(key) };
global.sessionStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
global.window = { location: { href: '', pathname: '/pos' } };
function reset() {
  storage.clear();
  storage.set('token', 'current');
  storage.set('user', '{"id":"cashier"}');
  storage.set('__prev_session_token', 'admin');
  window.location.href = '';
}
function reject(status, beforeResponse) {
  return async config => {
    beforeResponse?.();
    throw new AxiosError('test', 'ERR_BAD_RESPONSE', config, {}, { status, data: {}, config, headers: new AxiosHeaders(), statusText: 'test' });
  };
}
(async () => {
  const { loginDestination } = load('lib/login-destination.ts');
  assert.equal(loginDestination('TENANT_ADMIN', { pathname: '/pos', hash: '#nexopos-printer=fixture' }), '/pos#nexopos-printer=fixture');
  assert.equal(loginDestination('MANAGER', { pathname: '/pos' }), '/pos');
  assert.equal(loginDestination('CASHIER', { pathname: '/admin' }), '/pos');
  assert.equal(loginDestination('TENANT_ADMIN', { pathname: '//evil.example' }), '/dashboard');
  const sessions = load('lib/session-storage.ts');
  const alice = { id: 'alice', email: 'alice@test.invalid', tenantId: 'tenant', role: 'CASHIER' };
  const bob = { ...alice, id: 'bob', email: 'bob@test.invalid' };
  sessions.saveSession('alice-token', alice);
  storage.clear();
  assert.equal(sessions.restoreSession().user.id, 'alice', 'Reopening the browser restores the authenticated cashier');
  assert.equal(storage.get('token'), 'alice-token');
  const aliceTab = new Map(storage);
  sessions.saveSession('bob-token', bob);
  const bobTab = new Map(storage);
  storage.clear(); for (const [key, value] of aliceTab) storage.set(key, value);
  assert.equal(sessions.restoreSession().user.id, 'alice', 'Another cashier login never replaces an existing tab');
  sessions.updateSessionUser('alice-token', { ...alice, name: 'Alice updated' });
  sessions.forgetSession();
  assert.equal(sessions.restoreSession(), null, 'Explicit logout stays logged out');
  storage.clear();
  assert.equal(sessions.restoreSession().user.id, 'bob', 'Logging out of Alice preserves Bob on this device');
  storage.clear(); for (const [key, value] of bobTab) storage.set(key, value);
  sessions.forgetSession(); storage.clear();
  assert.equal(sessions.restoreSession(), null, 'An expired or logged out remembered session cannot restore itself');
  remembered.set('nexopos_remembered_session', 'broken-json');
  assert.equal(sessions.restoreSession(), null);
  remembered.clear();
  for (const client of [load('lib/api.ts').api, load('api/client.ts').apiClient]) {
    reset();
    await assert.rejects(client.post('/auth/login', {}, { adapter: reject(401) }));
    assert.equal(storage.get('token'), 'current', 'Invalid cashier password must preserve the active session');
    assert.equal(window.location.href, '');
    reset();
    await assert.rejects(client.get('/auth/me', { adapter: reject(401, () => storage.set('token', 'new-session')) }));
    assert.equal(storage.get('token'), 'new-session', 'An old response must not clear the new session');
    assert.equal(window.location.href, '');
    reset();
    await assert.rejects(client.get('/auth/me', { adapter: reject(401) }));
    assert.equal(storage.has('token'), false);
    assert.equal(storage.has('user'), false);
    assert.equal(storage.has('__prev_session_token'), false);
    assert.equal(window.location.href, '/login');
    reset();
    await assert.rejects(client.get('/sales/test/dte/pdf', { responseType: 'blob', adapter: reject(401) }));
    assert.equal(storage.get('token'), 'current', 'A document provider failure must not log out the cashier');
    assert.equal(window.location.href, '');
    reset();
    await assert.rejects(client.get('/auth/me', { responseType: 'blob', adapter: reject(401) }));
    assert.equal(storage.has('token'), false, 'Application authentication still expires normally');
    reset();
    await assert.rejects(client.get('/auth/me', { adapter: reject(500) }));
    assert.equal(storage.get('token'), 'current');
    reset();
    await assert.rejects(client.get('/auth/me', { adapter: async config => { throw new AxiosError('offline', 'ERR_NETWORK', config, {}); } }));
    assert.equal(storage.get('token'), 'current');
  }
  reset();
  const client = load('api/client.ts').apiClient;
  client.defaults.adapter = async config => {
    assert.equal(config.headers.Authorization, 'Bearer verified-cashier', 'Opening must use the verified cashier token');
    assert.equal(storage.get('token'), 'current', 'Credentials should change only after opening succeeds');
    return { status: 200, statusText: 'OK', headers: {}, config, data: { id: 'shift', branchId: 'branch' } };
  };
  const shift = await load('api/shifts.ts').openShift({ branchId: 'branch', userId: 'cashier', tenantId: 'tenant', initialAmount: 0 }, 'verified-cashier');
  assert.equal(shift.id, 'shift');
  client.defaults.adapter = async config => ({ status: 200, statusText: 'OK', headers: {}, config, data: '' });
  assert.equal(await load('api/shifts.ts').getShift('branch'), null, 'An empty missing-shift response must allow opening the authenticated cashier drawer');
  const { currentShiftKey } = load('api/shifts.ts');
  assert.notDeepEqual(currentShiftKey('branch', 'alice', 'tenant'), currentShiftKey('branch', 'bob', 'tenant'));
  assert.notDeepEqual(currentShiftKey('branch', 'alice', 'tenant'), currentShiftKey('branch', 'alice', 'other-tenant'));
  const { snapshotUsable } = load('offline/pos-storage.ts');
  const snapshot = { scope: JSON.stringify(['tenant', 'branch', 'alice']), savedAt: Date.now(), shift: { id: 'shift', status: 'OPEN', branchId: 'branch', openedById: 'alice' } };
  assert.equal(snapshotUsable(snapshot), true);
  assert.equal(snapshotUsable({ ...snapshot, shift: { ...snapshot.shift, openedById: 'bob' } }), false, 'Legacy shared drawers must not be reused by another cashier offline');
  assert.equal(snapshotUsable({ ...snapshot, scope: 'invalid' }), false);
  console.log('PASS: session handling, cashier authorization, isolated query keys and offline drawer ownership.');
})().catch(error => { console.error(error); process.exitCode = 1; });
