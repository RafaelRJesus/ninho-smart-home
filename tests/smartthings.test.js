import assert from 'node:assert/strict';
import test from 'node:test';
import { SmartThingsDriver, decode, describe } from '../server/drivers/smartthings.js';
import { newStore } from './helpers.js';

const item = (label, ids) => ({ deviceId: label, label, components: [{ id: 'main', capabilities: ids.map(id => ({ id })) }] });
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const token = (access, refresh) => json({ access_token: access, refresh_token: refresh, expires_in: 86399 });

function driver(answers) {
  const calls = [];
  const store = newStore();
  const http = async (url, options) => { calls.push({ url, ...options }); return answers.shift(); };
  return { calls, store, driver: new SmartThingsDriver({ clientId: 'id', clientSecret: 'segredo', redirectUri: 'https://httpbin.org/get', store, http }) };
}

test('reconhece TV e ar-condicionado Samsung', () => {
  assert.deepEqual([describe(item('TV', ['switch', 'audioVolume', 'audioMute']))].map(({ type, caps }) => [type, caps]), [['tv', ['power', 'volume', 'mute']]]);
  assert.equal(describe(item('Ar', ['switch', 'thermostatCoolingSetpoint', 'airConditionerMode'])).type, 'ac');
  assert.equal(describe(item('Sensor', ['battery'])), null);
});

test('lê o estado e ignora o que vier vazio', () => {
  assert.deepEqual(decode({ components: { main: {
    switch: { switch: { value: 'off' } }, thermostatCoolingSetpoint: { coolingSetpoint: { value: 23 } }, audioVolume: { volume: { value: null } },
  } } }), { power: false, temperature: 23 });
});

test('troca o código por token e aceita o endereço inteiro colado', async () => {
  const { driver: samsung, calls, store } = driver([token('a1', 'r1')]);
  await samsung.link('https://httpbin.org/get?code=Ab12Cd');
  const body = new URLSearchParams(calls[0].body);
  assert.equal(body.get('code'), 'Ab12Cd');
  assert.equal(body.get('redirect_uri'), 'https://httpbin.org/get');
  assert.equal(store.data.smartthings.refresh, 'r1');
  await assert.rejects(samsung.link('não sei'), /Não encontrei o código/);
});

test('renova o token vencido uma vez só, mesmo com pedidos simultâneos', async () => {
  const { driver: samsung, calls, store } = driver([token('novo', 'r2'), json({ ok: 1 }), json({ ok: 2 })]);
  store.data.smartthings = { access: 'velho', refresh: 'r1', expiresAt: 0 };
  await Promise.all([samsung.request('/devices'), samsung.request('/devices')]);
  assert.equal(calls.filter(call => call.url.endsWith('/oauth/token')).length, 1);
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer novo');
  assert.equal(store.data.smartthings.refresh, 'r2');
});

test('envia os comandos no formato do SmartThings', async () => {
  const { driver: samsung, calls, store } = driver([json({})]);
  store.data.smartthings = { access: 'a', refresh: 'r', expiresAt: Date.now() + 1e6 };
  await samsung.send({ id: 'x', externalId: 'ar1' }, { power: true, temperature: 22 });
  assert.deepEqual(JSON.parse(calls[0].body).commands, [
    { component: 'main', capability: 'switch', command: 'on' },
    { component: 'main', capability: 'thermostatCoolingSetpoint', command: 'setCoolingSetpoint', arguments: [22] },
  ]);
});
