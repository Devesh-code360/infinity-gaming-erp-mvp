const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');

const port = 3101;
const server = spawn(process.execPath, ['server.js'], {
  cwd: __dirname + '/..',
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore'
});

function get(path) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${path}`, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' } }, res => {
      let response = '';
      res.on('data', chunk => response += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: response }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

(async () => {
  try {
    let health;
    for (let i = 0; i < 20; i++) {
      try { health = await get('/api/health'); break; } catch (_) { await new Promise(r => setTimeout(r, 100)); }
    }
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);
    const stations = await get('/api/stations');
    assert.equal(stations.status, 200);
    assert.ok(JSON.parse(stations.body).length > 0);
    const invalidRate = await request('POST', '/api/rates', { platform: 'PC', rate: -1 });
    assert.equal(invalidRate.status, 400);
    const invalidBooking = await request('POST', '/api/bookings', { platform: 'XBOX', groupQuantity: 1, durationHours: 1 });
    assert.equal(invalidBooking.status, 400);
    console.log('Smoke tests passed.');
  } finally {
    server.kill();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
