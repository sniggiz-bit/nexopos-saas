const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(process.env.NEXOPOS_WEB_DIST || path.join(__dirname, '../apps/web/dist'));
const output = path.resolve(process.env.NEXOPOS_TEST_OUTPUT || path.join(__dirname, '../apps/print-agent/.build'));
const user = { id: 'resume-cashier', name: 'Cajero persistente', email: 'resume@example.test', role: 'TENANT_ADMIN', tenantId: 'resume-company', branchId: 'resume-branch', modules: ['POS'] };
const shift = { id: 'resume-shift', openedById: user.id, branchId: user.branchId, status: 'OPEN', initialAmount: 0, startTime: new Date().toISOString() };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  let file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'app-shell.html');
  const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ ...(process.env.NEXOPOS_TEST_BROWSER === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.routeWebSocket('**/*', socket => socket.close());
    let hasShift = false; let loginRequests = 0; let sales = 0; let localRequests = 0; let localBlocked = true;
    await context.addInitScript(() => { window.__testPrints = 0; window.print = () => { window.__testPrints++; }; });
    await context.route('https://127.0.0.1:18443/**', route => {
      localRequests++;
      if (localBlocked) return route.abort();
      const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Private-Network': 'true', 'Content-Type': 'application/json' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      return route.fulfill({ headers, body: JSON.stringify({ ok: true, token: 'b'.repeat(64), printers: [{ name: 'Impresora sin filtro de marca', port: 'USB001', offline: false, default: true }] }) });
    });
    await context.route('**/api/**', route => {
      const req = route.request(); const endpoint = new URL(req.url()).pathname; let body = [];
      if (endpoint.includes('/events/')) return route.abort();
      // Unavailable dashboard widgets must not end the authenticated cashier session.
      if (endpoint.startsWith('/api/dashboard/') || endpoint === '/api/dte-config/stats') return route.abort();
      if (endpoint === '/api/auth/login') { loginRequests++; throw Error('Current cashier should not need to log in again'); }
      if (endpoint === '/api/auth/me') body = { user };
      else if (endpoint === '/api/products') body = { data: [], total: 0, totalPages: 1 };
      else if (endpoint === '/api/branches') body = [{ id: user.branchId, name: 'Sucursal persistente' }];
      else if (endpoint.startsWith('/api/shifts/current/')) body = hasShift ? shift : null;
      else if (endpoint === '/api/shifts/open' && req.method() === 'POST') { assert.equal(req.headers().authorization, 'Bearer resume-token'); hasShift = true; body = shift; }
      else if (endpoint === '/api/shifts/overview') body = { active: hasShift, openCashiers: hasShift ? 1 : 0, initialAmount: 0, paymentMethods: { EFECTIVO: 0, DEBITO: 0, CREDITO: 0, TRANSFERENCIA: 0 } };
      else if (endpoint === '/api/dte-config/sales-mode') body = { mode: 'internal' };
      else if (endpoint.startsWith('/api/tenants/')) body = { id: user.tenantId, name: 'Empresa persistente', settings: {} };
      if (endpoint === '/api/sales' && req.method() === 'POST') sales++;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    let page = await context.newPage();
    await page.goto(origin + '/login');
    await page.evaluate(user => { sessionStorage.setItem('token', 'resume-token'); sessionStorage.setItem('user', JSON.stringify(user)); }, user);
    await page.goto(origin + '/pos');
    const opening = page.getByRole('dialog', { name: 'Apertura de Caja', exact: true });
    await opening.waitFor(); assert.equal(await opening.locator('input[type=password]').count(), 0);
    await opening.getByRole('button', { name: 'Abrir mi caja', exact: true }).click();
    await opening.waitFor({ state: 'hidden' }); assert.equal(loginRequests, 0);
    await page.getByRole('button', { name: 'Panel', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.locator('a[href="/pos"]').first().click();
    await page.getByRole('heading', { name: 'Punto de Venta', exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog', { name: 'Apertura de Caja', exact: true }).count(), 0);
    await page.close(); page = await context.newPage(); await page.goto(origin + '/pos');
    await page.getByRole('heading', { name: 'Punto de Venta', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('token')), 'resume-token');
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    assert(await page.getByRole('radio', { name: /Sistema/ }).isChecked());
    assert.equal(localRequests, 0, 'Universal printing must never depend on a connector');
    await page.getByRole('button', { name: 'Imprimir prueba sin venta', exact: true }).click();
    await page.getByText('Prueba abierta. Elige la impresora en el di\u00e1logo del sistema.', { exact: true }).waitFor();
    await page.getByRole('radio', { name: /Directa/ }).check();
    await page.getByRole('button', { name: /Ya lo instal/ }).click();
    await page.getByRole('alert').filter({ hasText: /No se pudo acceder al conector|bloque\u00f3 el acceso/ }).waitFor();
    await page.getByRole('button', { name: 'Usar Sistema: cualquier impresora', exact: true }).click();
    assert(await page.getByRole('button', { name: 'Imprimir prueba sin venta', exact: true }).isEnabled());
    await page.getByRole('radio', { name: /Directa/ }).check(); localBlocked = false;
    await page.getByRole('button', { name: /Ya lo instal/ }).click();
    await page.getByText('Conectado (Windows)', { exact: true }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Impresora instalada', exact: true }).inputValue(), 'Impresora sin filtro de marca');
    await page.getByRole('radio', { name: /Sistema/ }).check();
    const before = localRequests; await page.reload();
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    assert(await page.getByRole('radio', { name: /Sistema/ }).isChecked());
    assert.equal(localRequests, before, 'Reconnect must preserve the selected system mode');
    assert.equal(sales, 0); assert.equal(loginRequests, 0);
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'universal-printing.png') });
    await page.goto(origin + '/login');
    await page.waitForURL('**/dashboard');
    assert.equal(loginRequests, 0, 'The login page resumes a remembered session without requesting credentials');
    console.log('PASS: own drawer without another password, dashboard return, closed-tab recovery, universal printing, connector recovery and saved mode without sales.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
