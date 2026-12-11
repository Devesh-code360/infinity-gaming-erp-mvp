const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const baseDir = process.pkg ? path.dirname(process.execPath) : __dirname;
const dbPath = path.join(baseDir, 'gaming_center.db');
process.env.GAMING_ZONE_DB = dbPath;
process.env.PORT = process.env.PORT || '3000';

try {
  const { execFileSync } = require('child_process');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Infinity Gaming ERP is an MVP and requires an active internet connection for browser access and live updates.', 'Infinity Gaming ERP')"], { stdio: 'ignore' });
} catch (_) {
  console.log('Infinity Gaming ERP MVP requires an active internet connection.');
}

require('./server');
setTimeout(() => {
  const url = `http://localhost:${process.env.PORT}/`;
  const command = process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}, 1200);
