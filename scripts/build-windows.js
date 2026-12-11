const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

const pkgArgs = [
  path.join(root, 'launcher.js'), '--targets', 'node18-win-x64',
  '--output', path.join(dist, 'Infinity-Gaming-ERP.exe'),
  '--public', '--public-packages', '*'
];
const pkgBin = process.platform === 'win32'
  ? path.join(root, 'node_modules', '.bin', 'pkg.cmd')
  : path.join(root, 'node_modules', '.bin', 'pkg');
cp.execFileSync(pkgBin, pkgArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

fs.copyFileSync(path.join(root, 'gaming_center.db'), path.join(dist, 'gaming_center.db'));
const ignored = new Set(['.git', 'node_modules', 'dist', 'gaming_center.db', '.env']);
const sourceZip = path.join(dist, 'Infinity-Gaming-ERP-MVP-source.zip');
if (fs.existsSync(sourceZip)) fs.unlinkSync(sourceZip);
const files = fs.readdirSync(root).filter(name => !ignored.has(name));
const psItems = `@(${files.map(name => `'${name.replace(/'/g, "''")}'`).join(',')})`;
cp.execFileSync('powershell.exe', ['-NoProfile', '-Command',
  `$items = ${psItems} | ForEach-Object { Join-Path '${root.replace(/'/g, "''")}' $_ }; Compress-Archive -Path $items -DestinationPath '${sourceZip.replace(/'/g, "''")}' -Force`], { stdio: 'inherit' });
console.log(`Built ${path.relative(root, path.join(dist, 'Infinity-Gaming-ERP.exe'))}`);
console.log(`Built ${path.relative(root, sourceZip)}`);
