const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../web/dist');
const remote = process.env.NEXOPOS_VERIFY_BASE;
if (remote && remote !== 'https://nexopos.cl') throw Error('Unexpected verification origin');
const user = { id: 'installer-test-cashier', name: 'Cajero de prueba', email: 'fixture@example.test', role: 'CASHIER', tenantId: 'installer-test-company', branchId: 'installer-test-branch', modules: ['POS'] };
const server = http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  let file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'app-shell.html');
  const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.exe': 'application/octet-stream', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(file)] || 'application/octet-stream';
  response.writeHead(200, { 'Content-Type': mime }); fs.createReadStream(file).pipe(response);
});
(async () => {
  if (!remote) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  fs.mkdirSync(path.join(__dirname, '.build'), { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 900 } });
    await context.route('https://127.0.0.1:18443/**', route => route.abort());
    let writes = 0;
    await context.route('**/api/**', route => {
      const req = route.request(), endpoint = new URL(req.url()).pathname;
      if (req.method() === 'POST') writes++;
      if (endpoint.includes('/events/')) return route.abort();
      let data = [];
      if (endpoint === '/api/auth/me') data = { user };
      else if (endpoint === '/api/products') data = { data: [], total: 0, page: 1, totalPages: 1 };
      else if (endpoint === '/api/branches') data = [{ id: user.branchId, name: 'Sucursal de prueba' }];
      else if (endpoint.startsWith('/api/shifts/current/')) data = { id: 'installer-test-shift', branchId: user.branchId, openedById: user.id, initialAmount: 0, status: 'OPEN', startTime: new Date().toISOString() };
      else if (endpoint.startsWith('/api/tenants/')) data = { id: user.tenantId, name: 'Prueba de instalador', settings: {} };
      else if (endpoint === '/api/dte-config/sales-mode') data = { mode: 'internal' };
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    const page = await context.newPage();
    await page.addInitScript(user => {
      Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true });
      sessionStorage.setItem('token', 'installer-test-token'); sessionStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('nexopos_print_settings', JSON.stringify({ defaultFormat: '80mm', useWebSerial: false, directConnection: 'local', autoPrint: false }));
    }, user);
    const origin = remote || 'http://127.0.0.1:' + server.address().port;
    await page.goto(origin + '/pos');
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    await page.getByRole('radio', { name: /Directa/ }).check();
    const install = page.getByRole('link', { name: 'Descargar e instalar impresora', exact: true });
    await install.waitFor({ state: 'visible' });
    const downloadEvent = page.waitForEvent('download');
    await install.click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'nexopos-print-installer.exe');
    const received = path.join(__dirname, '.build/downloaded-installer.exe');
    await download.saveAs(received);
    const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(fs.readFileSync(received).subarray(0, 2).toString(), 'MZ');
    if (remote) {
      const response = await fetch(origin + '/downloads/nexopos-print-installer.exe');
      assert(response.ok);
      assert.equal(digest(received), crypto.createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'));
    } else {
      assert.equal(digest(received), digest(path.join(root, 'downloads/nexopos-print-installer.exe')));
      assert.equal(digest(received), digest(path.resolve(__dirname, '../web/public/downloads/nexopos-print-installer.exe')));
    }
    console.log('Installer SHA-256: ' + digest(received));
    const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('nexopos_print_settings')));
    assert.equal(settings.directConnection, 'local'); assert.equal(settings.useWebSerial, true);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('token')), 'installer-test-token');
    assert.equal(writes, 0, 'Downloading the installer must not create a sale or emit a document');
    assert(page.url().endsWith('/pos'));
    await page.screenshot({ path: path.join(__dirname, '.build/install-panel.png') });
    console.log('PASS: installer downloaded from POS, checksum matches, same session preserved, no sale created.');
  } finally { await browser.close(); if (!remote) await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
