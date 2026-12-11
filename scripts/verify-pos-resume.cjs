const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(process.env.NEXOPOS_WEB_DIST || path.join(__dirname, '../apps/web/dist'));
const output = path.resolve(process.env.NEXOPOS_TEST_OUTPUT || path.join(__dirname, '../apps/print-agent/.build'));
const user = { id: 'resume-cashier', name: 'Cajero persistente', email: 'resume@example.test', role: 'TENANT_ADMIN', tenantId: 'resume-company', branchId: 'resume-branch', modules: ['POS'] };
const products = Array.from({ length: 7 }, (_, i) => ({ id: 'layout-' + i, name: 'ADAPTADOR DE AUDIO AUXILIAR A LIGHTNING 3.5MM - PRODUCTO CON NOMBRE MUY LARGO ' + i, price: i === 0 ? 1234567 : 6500 + i * 100, stock: 99, unitType: i === 6 ? 'WEIGHT' : 'UNIT', sku: 'LAYOUT-' + i }));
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
    let directJobs = 0; let nativePrints = 0;
    await context.exposeFunction('__recordNativePrint', () => { nativePrints++; });
    await context.addInitScript(() => { window.__testPrints = 0; window.print = () => { window.__testPrints++; void window.__recordNativePrint(); }; });
    await context.route('https://127.0.0.1:18443/**', route => {
      localRequests++;
      if (localBlocked) return route.abort();
      if (route.request().method() === 'POST' && route.request().url().endsWith('/jobs')) directJobs++;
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
      else if (endpoint === '/api/products') body = { data: products, total: products.length, totalPages: 1 };
      else if (endpoint === '/api/branches') body = [{ id: user.branchId, name: 'Sucursal persistente' }];
      else if (endpoint.startsWith('/api/shifts/current/')) body = hasShift ? shift : null;
      else if (endpoint === '/api/shifts/open' && req.method() === 'POST') { assert.equal(req.headers().authorization, 'Bearer resume-token'); hasShift = true; body = shift; }
      else if (endpoint === '/api/shifts/overview') body = { active: hasShift, openCashiers: hasShift ? 1 : 0, initialAmount: 0, paymentMethods: { EFECTIVO: 0, DEBITO: 0, CREDITO: 0, TRANSFERENCIA: 0 } };
      else if (endpoint === '/api/dte-config/sales-mode') body = { mode: 'internal' };
      else if (endpoint.startsWith('/api/tenants/')) body = { id: user.tenantId, name: 'Empresa persistente', settings: {} };
      if (endpoint === '/api/sales' && req.method() === 'POST') {
        sales++;
        const payload = req.postDataJSON();
        body = { ...payload, id: 'resume-sale-' + sales, status: 'COMPLETED', dteType: 0, dteStatus: 'INTERNO',
          createdAt: new Date().toISOString(), total: payload.items.reduce((sum, item) => sum + item.quantity * item.price, 0),
          items: payload.items.map(item => ({ ...item, product: products.find(product => product.id === item.productId) })) };
      }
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
    // Regression: long names must never push prices outside the visible cart.
    for (const [index, product] of products.entries()) {
      await page.getByRole('button', { name: 'Agregar ' + product.name + ' al carrito', exact: true }).click();
      if (![0, 3, 6].includes(index)) continue;
      for (const width of [1024, 1366, 1920]) {
        await page.setViewportSize({ width, height: 768 });
        const layout = await page.locator('[aria-label="Productos del carrito"]').evaluate(viewport => {
          const bounds = viewport.getBoundingClientRect();
          return {
            overflow: viewport.scrollWidth > viewport.clientWidth + 1,
            prices: [...viewport.querySelectorAll('[data-cart-subtotal]')].map(price => {
              const box = price.getBoundingClientRect(); const style = getComputedStyle(price);
              const row = price.closest('[data-cart-item]'); const remove = row.querySelector('[title^="Eliminar"]');
              const button = remove.getBoundingClientRect();
              return { text: price.textContent, left: box.left >= bounds.left, right: box.right <= bounds.right, fits: price.scrollWidth <= price.clientWidth + 1, font: parseFloat(style.fontSize), actions: button.right <= bounds.right };
            })
          };
        });
        assert.equal(layout.overflow, false, 'Cart must not overflow horizontally at ' + width);
        assert.equal(layout.prices.length, index + 1);
        for (const price of layout.prices) {
          assert(price.left && price.right && price.fits && price.actions, JSON.stringify({ width, count: index + 1, price }));
          assert(price.font >= 14, 'Amounts must remain readable with many items');
        }
      }
    }
    await page.setViewportSize({ width: 1366, height: 768 });
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'cart-prices-visible.png') });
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
    const nativeBeforeDirect = nativePrints;
    await page.getByRole('button', { name: 'Imprimir prueba sin venta', exact: true }).click();
    await page.getByText('Prueba enviada al puerto. Comprueba el texto y el ancho en el papel.', { exact: true }).waitFor();
    assert.equal(directJobs, 1, 'Direct submits exactly one connector job');
    assert.equal(nativePrints, nativeBeforeDirect, 'Direct never calls window.print, including frames');
    localBlocked = true;
    await page.getByRole('button', { name: 'Imprimir prueba sin venta', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(nativePrints, nativeBeforeDirect, 'Failed direct printing must not fall back to a native dialog');
    assert(await page.getByRole('radio', { name: /Directa/ }).isChecked());
    localBlocked = false;
    await page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem('nexopos_print_settings'));
      localStorage.setItem('nexopos_print_settings', JSON.stringify({ ...settings, useWebSerial: true, defaultFormat: 'A4' }));
    });
    await page.reload();
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    assert(await page.getByRole('radio', { name: /Directa/ }).isChecked(), 'Legacy A4 must retain Direct after reload');
    assert.equal(await page.getByRole('button', { name: '80mm', exact: true }).getAttribute('aria-pressed'), 'true');
    assert(await page.getByRole('button', { name: 'A4', exact: true }).isDisabled());
    await page.evaluate(() => localStorage.setItem('nexopos_print_settings', JSON.stringify({ useWebSerial: false, autoPrint: true, defaultFormat: '58mm', directConnection: 'local' })));
    await page.reload();
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    assert(await page.getByRole('radio', { name: /Directa/ }).isChecked(), 'The previous pairing must automatically recover Direct from legacy System');
    await page.getByRole('button', { name: 'Cerrar configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    await page.getByRole('button', { name: 'Agregar ' + products[0].name + ' al carrito', exact: true }).click();
    await page.getByRole('button', { name: /COBRAR/ }).click();
    await page.getByRole('button', { name: /Confirmar pago/i }).click();
    await page.getByText('Enviado a la impresora', { exact: true }).waitFor();
    assert.equal(sales, 1); assert.equal(directJobs, 2); assert.equal(nativePrints, nativeBeforeDirect);
    await page.reload();
    localBlocked = true;
    await page.getByRole('button', { name: 'Agregar ' + products[0].name + ' al carrito', exact: true }).click();
    await page.getByRole('button', { name: /COBRAR/ }).click();
    await page.getByRole('button', { name: /Confirmar pago/i }).click();
    await page.getByText('Venta guardada. Impresi\u00f3n pendiente.', { exact: true }).waitFor();
    assert.equal(sales, 2); assert.equal(directJobs, 2); assert.equal(nativePrints, nativeBeforeDirect);
    localBlocked = false;
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    await page.getByRole('button', { name: /Ya lo instal/ }).click();
    await page.getByText('Conectado (Windows)', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Cerrar configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    await page.getByRole('button', { name: 'Reimprimir Ticket', exact: true }).click();
    await page.getByText('Enviado a la impresora', { exact: true }).waitFor();
    assert.equal(sales, 2); assert.equal(directJobs, 3); assert.equal(nativePrints, nativeBeforeDirect);
    await page.reload();
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    await page.getByRole('radio', { name: /Sistema/ }).check();
    await page.getByRole('button', { name: 'A4', exact: true }).click();
    await page.getByRole('radio', { name: /Directa/ }).check();
    assert.equal(await page.getByRole('button', { name: '80mm', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('radio', { name: /Sistema/ }).check();
    const before = localRequests; await page.reload();
    await page.getByRole('button', { name: 'Configuraci\u00f3n de impresi\u00f3n', exact: true }).click();
    assert(await page.getByRole('radio', { name: /Sistema/ }).isChecked());
    assert.equal(localRequests, before, 'Reconnect must preserve the selected system mode');
    assert.equal(sales, 2, 'Only two simulated checkouts; reprinting never creates another sale'); assert.equal(loginRequests, 0);
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'universal-printing.png') });
    await page.goto(origin + '/login');
    await page.waitForURL('**/dashboard');
    assert.equal(loginRequests, 0, 'The login page resumes a remembered session without requesting credentials');
    console.log('PASS: legacy printer restored, two simulated checkouts print automatically without native dialogs, failure stays pending, reprint creates no new sale, sessions and cart remain valid.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
