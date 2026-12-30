import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import test from 'node:test';
import { CameraDriver } from '../server/drivers/camera.js';
import { newStore, until } from './helpers.js';

test('guarda e remove câmera e monta a URL RTSP da Mibo', () => {
  const store = newStore();
  const driver = new CameraDriver({ store, check: false });
  const cam = driver.add({ name: 'Sala', ip: '192.168.10.50', key: 'CHAVE123', stream: 'sub' });
  assert.equal(driver.status.cameras.length, 1);
  assert.equal(driver.url(cam), 'rtsp://admin:CHAVE123@192.168.10.50:554/cam/realmonitor?channel=1&subtype=1&unicast=true&proto=Onvif');
  driver.remove(cam.id);
  assert.equal(driver.status.cameras.length, 0);
});

test('converte a câmera em MJPEG e envia para o navegador', async t => {
  const store = newStore();
  const driver = new CameraDriver({ store, check: false });
  driver.args = () => ['-nostdin', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=5', '-t', '1', '-an', '-f', 'mpjpeg', '-q:v', '8', 'pipe:1'];
  const cam = driver.add({ name: 'Sala', ip: '1.2.3.4', key: 'abc' });
  const chunks = [];
  let head = null;
  const res = new Writable({ write(chunk, _enc, cb) { chunks.push(chunk); cb(); } });
  res.writeHead = (status, headers) => { res.headersSent = true; head = { status, headers }; };
  res.status = () => res; res.json = () => {};
  let ended = false;
  res.on('finish', () => { ended = true; });
  driver.stream(cam.id, { on() {} }, res);
  await until(() => ended, 9000);
  assert.match(head.headers['Content-Type'], /multipart\/x-mixed-replace/);
  assert.ok(Buffer.concat(chunks).includes(Buffer.from('Content-type: image/jpeg')), 'tem quadro JPEG');
});
