const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { inflateRawSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { verifyRuntime } = require('./fetch-runtime.cjs');
const { writeZip } = require('./package.cjs');

test('rejects modified or incorrect private runtimes', () => {
  assert.throws(() => verifyRuntime(Buffer.from('not an executable')));
  assert.throws(() => verifyRuntime(Buffer.from('MZmodified')));
  const runtime = path.join(__dirname, '.build/runtime/node.exe');
  if (fs.existsSync(runtime)) verifyRuntime(fs.readFileSync(runtime));
});

test('fallback ZIP preserves nested runtime paths and file contents', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexopos-package-'));
  try {
    const source = path.join(temp, 'fixture'); fs.writeFileSync(source, 'private-runtime-test');
    const target = path.join(temp, 'test.zip');
    writeZip([{ name: 'runtime/node.exe', source }], target);
    const zip = fs.readFileSync(target), length = zip.readUInt32LE(18), nameLength = zip.readUInt16LE(26);
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    assert.equal(zip.subarray(30, 30 + nameLength).toString(), 'runtime/node.exe');
    assert.equal(inflateRawSync(zip.subarray(30 + nameLength, 30 + nameLength + length)).toString(), 'private-runtime-test');
    assert.throws(() => writeZip([{ name: '../config.json', source }], target));
  } finally { for (const file of fs.readdirSync(temp)) fs.unlinkSync(path.join(temp, file)); fs.rmdirSync(temp); }
});

test('installer includes only declared distribution files and needs no system Node', () => {
  const nsi = fs.readFileSync(path.join(__dirname, 'installer.nsi'), 'utf8');
  assert(!nsi.includes('File /r'), 'Do not accidentally bundle previous customer credentials');
  assert(nsi.includes('runtime\\node.exe'));
  assert(nsi.includes('RequestExecutionLevel user'));
  assert(nsi.includes('$WINDIR\\Sysnative\\WindowsPowerShell'), 'Use native 64-bit Windows PowerShell from the 32-bit installer');
  assert(!nsi.includes('ExecShell'), 'Installation must return to the existing POS tab');
  const install = fs.readFileSync(path.join(__dirname, 'install-windows.ps1'), 'utf8');
  assert(!install.includes('Get-Command node'));
  assert(install.includes('Get-FileHash'));
  assert(install.includes("Join-Path $runtimeDestination 'node.exe'"));
});

test('private runtime runs with no system Node on PATH', { skip: process.platform !== 'win32' || !fs.existsSync(path.join(__dirname, '.build/runtime/node.exe')) }, () => {
  const result = spawnSync(path.join(__dirname, '.build/runtime/node.exe'), ['--version'], { env: { ...process.env, PATH: process.env.WINDIR + '\\System32' }, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'v' + require('./runtime-lock.json').version);
});
