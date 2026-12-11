const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(relative, dependencies) {
  const filename = path.resolve(__dirname, '../apps/web/src', relative);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (!(name in dependencies)) throw Error('Unexpected dependency: ' + name);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

module.exports = async storage => {
  const key = 'nexopos_print_settings';
  const previousWindow = global.window;
  global.window = new EventTarget();
  try {
    const { usePrintSettings } = load('hooks/usePrintSettings.ts', {
      react: { useMemo: fn => fn(), useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    });
    storage.set(key, JSON.stringify({ useWebSerial: true, defaultFormat: 'A4', directConnection: 'local', autoPrint: false }));
    let settings = usePrintSettings();
    assert.equal(settings.useWebSerial, true);
    assert.equal(settings.defaultFormat, '80mm', 'Recover legacy direct/A4 settings as thermal, never System');
    assert.equal(settings.autoPrint, true);
    settings.setDefaultFormat('58mm');
    assert.equal(usePrintSettings().defaultFormat, '58mm');
    settings.setUseWebSerial(false); settings.setDefaultFormat('A4');
    assert.equal(usePrintSettings().defaultFormat, 'A4', 'Explicit System A4 stays available');
    settings.setUseWebSerial(true);
    assert.equal(usePrintSettings().defaultFormat, '80mm', 'Switching from System A4 to Direct must work');
    assert.equal(usePrintSettings().useWebSerial, true);
    storage.set('nexopos_local_printer', JSON.stringify({ token: 'a'.repeat(64), printer: 'POS-80 configurada' }));
    storage.set(key, JSON.stringify({ useWebSerial: false, autoPrint: true, defaultFormat: 'A4', directConnection: 'serial' }));
    settings = usePrintSettings();
    assert.equal(settings.mode, 'automatic');
    assert.equal(settings.useWebSerial, true, 'Previously paired devices recover Direct even if legacy System was saved');
    assert.equal(settings.directConnection, 'local');
    assert.equal(settings.defaultFormat, '80mm');
    storage.set(key, JSON.stringify({ useWebSerial: false, autoPrint: false, defaultFormat: 'A4' }));
    assert.equal(usePrintSettings().mode, 'system', 'An old explicit manual-only configuration must not be overridden');
    storage.set(key, JSON.stringify({ useWebSerial: false, autoPrint: true, defaultFormat: 'A4' }));
    settings = usePrintSettings();
    settings.setUseWebSerial(false);
    assert.equal(usePrintSettings().mode, 'system');
    assert.equal(usePrintSettings().useWebSerial, false, 'A new explicit manual choice is respected');
    assert.equal(usePrintSettings().autoPrint, false);
    storage.delete('nexopos_local_printer');
    storage.delete(key);
  } finally { global.window = previousWindow; }

  let ready = true; let jobs = 0; let nativeDialogs = 0; let pdfDialogs = 0; let connections = 0; let available = true;
  class SilentPrintError extends Error {}
  class LocalPrintError extends Error {}
  class DirectPrintWriteError extends Error {}
  const snapshot = () => ({ status: ready ? 'connected' : 'disconnected' });
  const { printSaleAction } = load('components/pos/receipts/ReceiptRenderer.tsx', {
    '@/utils/localPrinter': { localPrinter: { getSnapshot: snapshot, connect: async () => { connections++; ready = available; } }, LocalPrintError },
    '@/utils/serialPrinter': { serialPrinter: { getSnapshot: snapshot }, DirectPrintWriteError },
    '@/utils/silentSalePrint': { SilentPrintError, sendSaleToPrinter: async (_sale, _format, _tenant, _options, transport) => {
      if (!transport.isReady() || !await transport.write(new Uint8Array([27, 64]))) throw new SilentPrintError('Disconnected');
    } },
    react: { createElement: () => null },
    'react-dom/server': { renderToString: () => '<div>Test receipt</div>' },
    '@/api/dte-config': { getDtePrintData: () => undefined, openDtePdf: async () => { pdfDialogs++; } },
    './Ticket80mm': { Ticket80mm: () => null }, './Ticket58mm': { Ticket58mm: () => null }, './InvoiceA4': { InvoiceA4: () => null },
    '@/utils/print': { printThroughIframe: async () => { nativeDialogs++; } },
  });
  const internal = { id: 'routing-test', dteType: 0 };
  const fiscal = { ...internal, dteType: 39, dteVerifiedAt: '2026-12-11', dteProviderId: 'issued', dtePdfUrl: '/api/sales/routing-test/dte/pdf' };
  const write = async () => { jobs++; return true; };
  for (const sale of [internal, fiscal]) {
    for (const connection of ['local', 'serial']) {
      for (const format of ['58mm', '80mm']) await printSaleAction(sale, format, undefined, true, write, { connection });
      await assert.rejects(printSaleAction(sale, 'A4', undefined, true, write, { connection }), SilentPrintError);
    }
  }
  assert.equal(jobs, 8, 'One direct job per request');
  ready = false;
  await assert.rejects(printSaleAction(fiscal, '80mm', undefined, true, write, { connection: 'local' }), SilentPrintError);
  assert.equal(jobs, 8, 'Disconnected printers must not resend');
  assert.equal(nativeDialogs + pdfDialogs, 0, 'Direct never opens browser or PDF printing, including failures and A4');
  for (const format of ['58mm', '80mm', 'A4']) {
    ready = false;
    await printSaleAction(fiscal, format, undefined, false, write, { connection: 'local', automatic: true });
  }
  assert.equal(connections, 3, 'Automatic checkout reconnects the configured local printer before writing');
  assert.equal(jobs, 11, 'Legacy System automatic checkout still submits one silent job');
  ready = false; available = false;
  await assert.rejects(printSaleAction(fiscal, '80mm', undefined, false, write, { connection: 'local', automatic: true }), SilentPrintError);
  assert.equal(jobs, 11);
  assert.equal(nativeDialogs + pdfDialogs, 0, 'Automatic checkout can never reach native HTML or PDF dialogs, regardless of legacy settings');
  await printSaleAction(internal, 'A4', undefined, false);
  await printSaleAction(fiscal, 'A4', undefined, false);
  assert.equal(nativeDialogs, 1); assert.equal(pdfDialogs, 1);
  const reportFile = path.resolve(__dirname, '../apps/web/src/components/pos/CloseShiftModal.tsx');
  const reportSource = ts.createSourceFile(reportFile, fs.readFileSync(reportFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  function find(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(reportSource) === 'handlePrintReport') handler = node.initializer;
    ts.forEachChild(node, find);
  }
  find(reportSource); assert(handler, 'Use the actual close-shift print handler');
  const reportModule = ts.transpileModule('module.exports = ' + handler.getText(reportSource), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let reportDialogs = 0; let reportErrors = 0; let reportWrites = 0;
  class Encoder {
    initialize() { return this; } printWidth() { return this; } newline() { return this; } line() { return this; } cut() { return this; }
    encode() { return new Uint8Array([27, 64]); }
  }
  async function report(direct, sent, format = '80mm') {
    const module = { exports: {} };
    new Function('module', 'closedShift', 'useWebSerial', 'printBytes', 'defaultFormat', 'columns80', 'cutPaper', 'EscPosEncoder', 'thermalColumns', 'receiptText', 'toast', 'printThroughIframe', reportModule)(
      module, { textReport: 'Reporte Z de prueba' }, direct, async () => { reportWrites++; return sent; }, format, 48, true, Encoder, () => 48, text => text, () => { reportErrors++; }, async () => { reportDialogs++; });
    await module.exports();
  }
  await report(true, true); await report(true, false); await report(true, false, 'A4');
  assert.equal(reportWrites, 2); assert.equal(reportErrors, 2);
  assert.equal(reportDialogs, 0, 'A failed Z report must never open a system dialog');
  await report(false, false, 'A4'); assert.equal(reportDialogs, 1);
  console.log('PASS: Direct settings persist, legacy A4 recovers, sale and Z-report failures never open native/PDF dialogs, explicit System remains available.');
};
