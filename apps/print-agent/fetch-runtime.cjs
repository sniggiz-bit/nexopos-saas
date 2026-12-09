const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const lock = require('./runtime-lock.json');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function verifyRuntime(bytes) {
  if (bytes.subarray(0, 2).toString() !== 'MZ' || digest(bytes) !== lock.sha256) throw Error('El entorno de impresion no coincide con la version verificada.');
}
async function download(url, limit) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error('No se pudo descargar el componente oficial: HTTP ' + response.status);
  let size = 0; const chunks = [];
  for await (const part of response.body) { size += part.length; if (size > limit) throw Error('Componente demasiado grande.'); chunks.push(part); }
  return Buffer.concat(chunks);
}
async function ensureRuntime(directory = path.join(__dirname, '.build/runtime')) {
  await fs.mkdir(directory, { recursive: true });
  const target = path.join(directory, 'node.exe');
  let bytes;
  try { bytes = await fs.readFile(target); verifyRuntime(bytes); } catch {
    bytes = process.env.NEXOPOS_NODE_EXE ? await fs.readFile(process.env.NEXOPOS_NODE_EXE) : await download(lock.url, 128 * 1024 * 1024);
    verifyRuntime(bytes); await fs.writeFile(target, bytes);
  }
  let license;
  try { license = await fs.readFile(path.join(directory, 'LICENSE')); } catch {
    license = await download(lock.licenseUrl, 1024 * 1024);
    await fs.writeFile(path.join(directory, 'LICENSE'), license);
  }
  if (!license.toString().includes('Node.js')) throw Error('Falta la licencia del componente incluido.');
  await fs.writeFile(path.join(directory, 'runtime.json'), JSON.stringify({ version: lock.version, platform: lock.platform, sha256: lock.sha256 }, null, 2));
  return directory;
}
module.exports = { ensureRuntime, verifyRuntime };
if (require.main === module) ensureRuntime(process.argv[2]).then(() => console.log('Verified private Windows runtime: ' + lock.version)).catch(error => { console.error(error.message); process.exitCode = 1; });
