const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ensureRuntime } = require('./fetch-runtime.cjs');
const files = ['server.cjs', 'worker.cjs', 'windows.ps1', 'install-windows.ps1', 'uninstall-windows.ps1', 'launch-hidden.ps1', 'install.cmd', 'README.md'];
async function build(output = path.resolve(__dirname, '../web/public/downloads')) {
  const payload = path.join(__dirname, '.build/payload');
  await fs.mkdir(payload, { recursive: true }); await fs.mkdir(output, { recursive: true });
  for (const file of files) await fs.copyFile(path.join(__dirname, file), path.join(payload, file));
  const runtime = await ensureRuntime();
  await fs.mkdir(path.join(payload, 'runtime'), { recursive: true });
  for (const file of ['node.exe', 'LICENSE', 'runtime.json']) await fs.copyFile(path.join(runtime, file), path.join(payload, 'runtime', file));
  const target = path.join(output, 'nexopos-print-installer.exe');
  const prefix = process.platform === 'win32' ? '/' : '-';
  const result = spawnSync(process.env.MAKENSIS || 'makensis', [prefix + 'V2', prefix + 'DPAYLOAD_DIR=' + payload, prefix + 'DOUTPUT_FILE=' + target, path.join(__dirname, 'installer.nsi')], { stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw Error('No se pudo compilar el instalador: ' + (result.error?.message || result.status));
  const executable = await fs.readFile(target);
  if (executable.subarray(0, 2).toString() !== 'MZ') throw Error('El instalador generado no es un ejecutable de Windows.');
  console.log('Windows installer generated: ' + target);
}
module.exports = { build };
if (require.main === module) build(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
