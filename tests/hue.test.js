import assert from 'node:assert/strict';
import test from 'node:test';
import { HueDriver } from '../server/drivers/hue.js';
import { newStore } from './helpers.js';

const fakeBridge = () => {
  const calls = [];
  const lights = [
    { id: 'aaa', metadata: { name: 'Luz Sala' }, on: { on: true }, dimming: { brightness: 72.4 } },
    { id: 'bbb', metadata: { name: 'Abajur' }, on: { on: false } },
  ];
  const request = async (ip, path, options = {}) => {
    calls.push({ ip, path, ...options });
    if (path === '/api') return [{ success: { username: 'chave-123' } }];
    if (path === '/clip/v2/resource/light') return { data: lights };
    return {};
  };
  return { request, calls, lights };
};

test('pareia só quando o botão foi apertado', async () => {
  const store = newStore();
  const linkNotPressed = async () => [{ error: { type: 101, description: 'link button not pressed' } }];
  const driver = new HueDriver({ store, request: linkNotPressed });
  await assert.rejects(driver.pair('192.168.10.2'), /Aperte o botão/);
  assert.equal(driver.status.configured, false);
});

test('pareia, descobre as lâmpadas e envia brilho', async () => {
  const store = newStore();
  const bridge = fakeBridge();
  const driver = new HueDriver({ store, request: bridge.request });
  const status = await driver.pair('192.168.10.2');
  assert.equal(status.configured, true);
  assert.equal(store.data.hue.key, 'chave-123');

  const devices = await driver.discover();
  assert.deepEqual(devices.map(d => d.name), ['Luz Sala', 'Abajur']);
  assert.deepEqual(devices[0].caps, ['power', 'brightness']);
  assert.deepEqual(devices[1].caps, ['power']);

  const states = [];
  driver.start((id, state) => states.push([id, state]));
  await driver.refresh();
  assert.equal(states.find(([id]) => id === 'hue:aaa')[1].brightness, 72);
  assert.equal(states.find(([id]) => id === 'hue:aaa')[1].power, true);

  await driver.send({ externalId: 'aaa' }, { power: true, brightness: 40 });
  const put = bridge.calls.find(call => call.method === 'PUT');
  assert.equal(put.path, '/clip/v2/resource/light/aaa');
  assert.deepEqual(put.body, { on: { on: true }, dimming: { brightness: 40 } });
});

test('lâmpada de cor: expõe cor e tom, e envia xy/mirek', async () => {
  const store = newStore();
  const calls = [];
  const colorLight = {
    id: 'ccc', metadata: { name: 'Fita LED' }, on: { on: true },
    dimming: { brightness: 50 }, color: { xy: { x: 0.3, y: 0.3 } },
    color_temperature: { mirek: 303 }, // meio da faixa → ~50
  };
  const request = async (ip, path, options = {}) => {
    calls.push({ ip, path, ...options });
    if (path === '/api') return [{ success: { username: 'k' } }];
    if (path === '/clip/v2/resource/light') return { data: [colorLight] };
    return {};
  };
  const driver = new HueDriver({ store, request });
  await driver.pair('192.168.10.2');

  const [device] = await driver.discover();
  assert.deepEqual(device.caps, ['power', 'brightness', 'warmth', 'color']);

  const states = [];
  driver.start((id, state) => states.push(state));
  await driver.refresh();
  assert.equal(states[0].warmth, 50);

  await driver.send({ externalId: 'ccc' }, { warmth: 0 }); // 0 = quente → mirek máximo (454)
  await driver.send({ externalId: 'ccc' }, { color: 0 });  // vermelho
  const puts = calls.filter(c => c.method === 'PUT');
  assert.equal(puts[0].body.color_temperature.mirek, 454);
  assert.ok(puts[1].body.color.xy.x > 0.6 && puts[1].body.color.xy.y < 0.35); // vermelho fica no canto
});
