'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = process.env.MOTIONGUARD_HB_DIR;
assert.ok(root, 'MOTIONGUARD_HB_DIR required');
const hb = path.join(root, 'node_modules/homebridge');
const manifest = require(path.join(hb, 'package.json'));
const bin = path.join(hb, typeof manifest.bin === 'string' ? manifest.bin : manifest.bin.homebridge);
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function run(t, settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motionguard-hb-'));
  const port = await freePort();
  const marker = 'synthetic-certification-key-not-a-real-secret';
  const config = { bridge: { name: 'MotionGuard CI', username: '02:00:00:00:00:01', port, pin: '031-45-154' },
    accessories: [], platforms: [{ platform: 'HueMotionRestore', name: 'MotionGuard CI', ...settings }] };
  fs.writeFileSync(path.join(dir,'config.json'), JSON.stringify(config));
  const child = spawn(process.execPath, [bin, '-U', dir, '-P', path.join(root,'node_modules')], { stdio: ['ignore','pipe','pipe'] });
  let output = '';
  const exited = new Promise((resolve,reject) => { child.once('error',reject); child.once('exit',(code,signal)=>resolve({code,signal})); });
  child.stdout.on('data', c => { output += c; });
  child.stderr.on('data', c => { output += c; });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited; fs.rmSync(dir,{recursive:true,force:true}); });
  const deadline = Date.now()+30000;
  while (!/Homebridge v[^\n]*running on port/i.test(output) && Date.now()<deadline && child.exitCode===null && child.signalCode===null) await new Promise(r=>setTimeout(r,100));
  assert.match(output,/Loaded plugin: homebridge-hue-motion-restore@0\.9\.0-beta\.1/i,output);
  assert.match(output,/Homebridge v[^\n]*running on port/i,output);
  // Allow asynchronous startup validation and network failure to finish before shutdown.
  await new Promise(r=>setTimeout(r, settings.bridgeHost === '192.168.254.254' ? 10000 : 1000));
  assert.equal(child.exitCode,null,output);
  child.kill('SIGTERM');
  let timer;
  const result = await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Shutdown exceeded 12 seconds')),12000);})]).finally(()=>clearTimeout(timer));
  assert.ok(result.code===0 || result.code===143 || result.signal==='SIGTERM',output);
  assert.ok(!output.includes(marker),'credential leaked into logs');
  assert.doesNotMatch(output,/UnhandledPromiseRejection|uncaughtException|Unhandled rejection/i);
  const probe=net.createServer();
  await new Promise((resolve,reject)=>probe.once('error',reject).listen(port,'127.0.0.1',resolve));
  await new Promise(resolve=>probe.close(resolve));
}
const secured={hueApplicationKey:'synthetic-certification-key-not-a-real-secret',certificateFingerprint:'ab'.repeat(32),bridgeId:'001788FFFE123456',lights:['fake-light']};
test('Homebridge starts and stops with no plugin settings', {timeout:55000}, async t=>run(t,{}));
test('Homebridge survives invalid Hue configuration', {timeout:55000}, async t=>run(t,{...secured,bridgeHost:'not-a-private-ip'}));
test('Homebridge survives unreachable Hue bridge', {timeout:65000}, async t=>run(t,{...secured,bridgeHost:'192.168.254.254'}));
