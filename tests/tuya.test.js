import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import net from 'node:net';
import test from 'node:test';
import TuyAPI from 'tuyapi';
import { TuyaDriver } from '../server/drivers/tuya.js';
import { decode, describe, encode } from '../server/drivers/tuya-map.js';
import { Home } from '../server/home.js';
import { newStore, until } from './helpers.js';

const require = createRequire(import.meta.url);
const { MessageParser, CommandType } = require('tuyapi/lib/message-parser');
const KEY = '0123456789abcdef';
const gangs = [1, 2, 3].map(dp => ({ code: `switch_${dp}`, dp, spec: { type: 'bool' } }));

test('interruptor de três teclas vira três dispositivos independentes', () => {
  const devices = describe({ id: 'abc', name: 'Interruptor', category: 'kg' }, gangs);
  assert.deepEqual(devices.map(device => device.name), ['Interruptor 1', 'Interruptor 2', 'Interruptor 3']);
  assert.ok(devices.every(device => device.type === 'light'));
  assert.deepEqual(encode(devices[1], { power: true }, gangs).map(({ dp, value }) => [dp, value]), [[2, true]]);
  assert.deepEqual(decode(devices[2], { switch_1: true, switch_3: false }, gangs), { power: false });
});

test('converte brilho e temperatura para a escala do aparelho', () => {
  const props = [{ code: 'switch_led', dp: 20 }, { code: 'bright_value_v2', dp: 22, spec: { min: 10, max: 1000 } }, { code: 'temp_set', dp: 2, spec: { scale: 1 } }];
  const [device] = describe({ id: 'x', category: 'dj' }, props);
  const commands = encode(device, { brightness: 50, temperature: 22 }, props);
  assert.deepEqual(commands.map(item => item.value), [505, 220]);
  assert.deepEqual(decode(device, { switch_led: true, bright_value_v2: 505, temp_set: 220 }, props), { power: true, brightness: 50, temperature: 22 });
});

/** Aparelho Tuya falso que fala o protocolo 3.3 de verdade por TCP. */
async function fakeDevice(dps) {
  const parser = new MessageParser({ key: KEY, version: '3.3' });
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('data', data => {
      for (const { commandByte, payload, sequenceN } of parser.parse(data)) {
        const reply = (command, body) => socket.write(parser.encode({ data: body, commandByte: command, sequenceN, encrypted: true }));
        if (commandByte === CommandType.DP_QUERY) reply(CommandType.DP_QUERY, { dps });
        if (commandByte === CommandType.CONTROL) { Object.assign(dps, payload.dps); reply(CommandType.STATUS, { dps: payload.dps }); }
      }
    });
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  return { port: server.address().port, close: () => { sockets.forEach(socket => socket.destroy()); server.close(); } };
}

function setup(port, sent = []) {
  const store = newStore();
  let announce;
  const cloud = {
    listDevices: async () => [{ id: 'abc', name: 'Interruptor', category: 'kg', localKey: KEY }],
    properties: async () => gangs,
    states: async ids => new Map(ids.map(id => [id, { online: true, values: { switch_1: false, switch_2: true } }])),
    send: async (id, commands) => { sent.push([id, commands]); },
  };
  const driver = new TuyaDriver({ cloud, store, connect: options => new TuyAPI({ ...options, port }), listen: found => { announce = found; return () => {}; } });
  const home = new Home({ store, drivers: { tuya: driver } });
  return { home, driver, dps: null, announce: () => announce({ id: 'abc', ip: '127.0.0.1', version: '3.3' }) };
}

test('controla o aparelho direto pela rede local, sem usar a nuvem', async t => {
  const dps = { 1: true, 2: false, 3: false };
  const sent = [];
  const device = await fakeDevice(dps);
  const { home, driver, announce } = setup(device.port, sent);
  t.after(() => { home.stop(); device.close(); });
  home.start();
  await home.sync();
  announce();
  await until(() => home.states.get('tuya:abc:switch_1')?.via === 'local' && home.states.get('tuya:abc:switch_1').power === true);
  await home.command('tuya:abc:switch_2', { power: true });
  assert.deepEqual(dps, { 1: true, 2: true, 3: false });
  assert.deepEqual(sent, []);
  assert.equal(driver.status.local, 1);
});

test('usa a nuvem quando o aparelho não está na rede local', async t => {
  const sent = [];
  const { home } = setup(1, sent);
  t.after(() => home.stop());
  home.start();
  await home.sync();
  await until(() => home.states.get('tuya:abc:switch_2')?.power === true);
  await home.command('tuya:abc:switch_3', { power: true });
  assert.deepEqual(sent, [['abc', [{ code: 'switch_3', value: true }]]]);
});

test('marca como sem conexão quando o aparelho local cai', async t => {
  const device = await fakeDevice({ 1: true, 2: false, 3: false });
  const { home, announce } = setup(device.port);
  t.after(() => home.stop());
  home.start();
  await home.sync();
  announce();
  await until(() => home.states.get('tuya:abc:switch_1')?.via === 'local' && home.states.get('tuya:abc:switch_1').power);
  device.close();
  await until(() => home.states.get('tuya:abc:switch_1').online === false);
});

test('modo só rede local não usa a nuvem como reserva', async t => {
  const sent = [];
  const { home, driver } = setup(1, sent); // porta 1: não conecta local
  driver.store.data.localOnly = true;
  t.after(() => home.stop());
  home.start();
  await home.sync(); // descobrir ainda usa a nuvem (ação explícita)
  await home.command('tuya:abc:switch_3', { power: true }).then(() => { throw new Error('devia falhar'); }, () => {});
  assert.deepEqual(sent, [], 'não enviou pela nuvem');
  assert.equal(driver.status.localOnly, true);
});

test('lê o consumo (cur_power) quando a tomada mede energia', () => {
  const props = [{ code: 'switch_1', dp: 1 }, { code: 'cur_power', dp: 19, spec: { scale: 1 } }];
  const [device] = describe({ id: 'z', category: 'cz' }, props);
  assert.equal(decode(device, { switch_1: true, cur_power: 453 }, props).watts, 45);
});

test('luz RGB: expõe cor/tom, troca de modo e converte valores', () => {
  const props = [
    { code: 'switch_led', dp: 20 },
    { code: 'bright_value_v2', dp: 22, spec: { min: 10, max: 1000 } },
    { code: 'temp_value_v2', dp: 23, spec: { min: 0, max: 1000 } },
    { code: 'colour_data_v2', dp: 24, spec: { type: 'string' } },
    { code: 'work_mode', dp: 21, spec: { type: 'enum' } },
  ];
  const [device] = describe({ id: 'led', category: 'dj' }, props);
  assert.deepEqual(device.caps, ['power', 'brightness', 'warmth', 'color']);

  const warm = encode(device, { warmth: 0 }, props);
  assert.deepEqual(warm.map(c => [c.dp, c.value]), [[23, 0], [21, 'white']]);

  const red = encode(device, { color: 0 }, props);
  assert.equal(red[0].dp, 24);
  assert.equal(red[0].value.slice(0, 4), '0000'); // matiz 0 = vermelho
  assert.deepEqual(red[1], { ...props[4], value: 'colour' });

  const state = decode(device, { switch_led: true, temp_value_v2: 1000, colour_data_v2: '016803e803e8' }, props);
  assert.equal(state.warmth, 100);
  assert.equal(state.color, 360 % 360 === 0 ? 0 : 360); // 0x168 = 360 -> 0
});
