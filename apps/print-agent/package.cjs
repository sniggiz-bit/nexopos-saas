const fs = require('node:fs');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
const { ensureRuntime } = require('./fetch-runtime.cjs');
const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
function crc(data) { let value = 0xffffffff; for (const byte of data) value = table[(value ^ byte) & 255] ^ value >>> 8; return (value ^ 0xffffffff) >>> 0; }
function writeZip(entries, target) {
  const local = [], central = []; let offset = 0;
  for (const { name, source } of entries) {
    if (!/^[a-zA-Z0-9_./-]+$/.test(name) || name.includes('..') || name.startsWith('/')) throw Error('Ruta ZIP no valida.');
    const filename = Buffer.from(name), data = fs.readFileSync(source), compressed = deflateRawSync(data, { level: 9 }), checksum = crc(data);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(8, 8); header.writeUInt16LE(33, 12); header.writeUInt32LE(checksum, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(filename.length, 26);
    local.push(header, filename, compressed);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10); entry.writeUInt16LE(33, 14); entry.writeUInt32LE(checksum, 16); entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(filename.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, filename); offset += header.length + filename.length + compressed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, Buffer.concat([...local, directory, end]));
}
async function packageZip(target = path.resolve(__dirname, '../web/public/downloads/nexopos-print-windows.zip')) {
  const runtime = await ensureRuntime();
  const files = ['server.cjs', 'worker.cjs', 'windows.ps1', 'install-windows.ps1', 'uninstall-windows.ps1', 'launch-hidden.ps1', 'install.cmd', 'README.md'];
  const entries = files.map(name => ({ name, source: path.join(__dirname, name) }));
  for (const name of ['node.exe', 'LICENSE', 'runtime.json']) entries.push({ name: 'runtime/' + name, source: path.join(runtime, name) });
  writeZip(entries, target); console.log('Packaged connector with private Windows runtime');
}
module.exports = { writeZip, packageZip };
if (require.main === module) packageZip(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
