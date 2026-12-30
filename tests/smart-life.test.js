import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { SmartLife, decrypt, encrypt, keysFor, signature } from '../server/drivers/smart-life.js';
import { TuyaDriver } from '../server/drivers/tuya.js';
import { Home } from '../server/home.js';
import { newStore } from './helpers.js';

const relation = (dpId, statusCode, extra = {}) => ({ dpId, dpCode: statusCode, statusCode, supportLocal: true, valueDesc: '{}', ...extra });

/** Nuvem falsa do Smart Life: confere a assinatura e cifra as respostas como a verdadeira. */
function fakeCloud() {
  const cloud = { scanned: false, access: 'acc-1', refresh: 'ref-1', calls: [], commands: [], renewals: 0 };
  const json = body => ({ ok: true, status: 200, json: async () => body });
  cloud.http = async (address, { method = 'GET', headers = {}, body } = {}) => {
    const url = new URL(address);
    if (url.hostname === 'apigw.iotbing.com') {
      if (method === 'POST') return json(url.searchParams.get('usercode') === 'Abc123' ? { success: true, result: { qrcode: 'qr-1' } } : { success: false, msg: 'user code invalid' });
      return json(cloud.scanned ? { success: true, t: Date.now(), result: { access_token: cloud.access, refresh_token: cloud.refresh, expire_time: 7200, endpoint: 'https://apigw.exemplo.com', uid: 'u' } } : { success: false });
    }
    const { hash, secret } = keysFor(headers['X-requestId'], cloud.refresh);
    const query = url.searchParams.get('encdata') || '';
    const payload = body ? JSON.parse(body).encdata : '';
    if (headers['X-token'] !== cloud.access || headers['X-sign'] !== signature(hash, headers, query, payload)) return json({ success: false, msg: 'sign invalid' });
    cloud.calls.push(`${method} ${url.pathname}`);
    const answer = result => json({ success: true, t: Date.now(), result: encrypt(result, secret) });
    if (url.pathname.startsWith('/v1.0/m/token/')) {
      cloud.renewals += 1;
      const response = answer({ accessToken: 'acc-2', refreshToken: 'ref-2', expireTime: 7200, uid: 'u' });
      Object.assign(cloud, { access: 'acc-2', refresh: 'ref-2' });
      return response;
    }
    const item = { id: 'dev1', name: 'Tomada da sala', category: 'cz', local_key: '0123456789abcdef', sub: false, online: true, status: [{ code: 'switch_1', value: true }] };
    if (url.pathname.endsWith('/users/homes')) return answer([{ ownerId: 42, name: 'Casa' }]);
    if (url.pathname.endsWith('/home/devices')) return answer(decrypt(query, secret).homeId === '42' ? [item] : []);
    if (url.pathname.endsWith('/devices/dev1/status')) return answer({ productKey: 'p', dpStatusRelationDTOS: [relation(1, 'switch_1'), relation(9, 'countdown_1', { supportLocal: false })] });
    if (url.pathname.endsWith('/devices/detail')) return answer([item]);
    if (method === 'POST') { cloud.commands.push([url.pathname, decrypt(payload, secret)]); return answer(true); }
    return json({ success: false, msg: 'rota desconhecida' });
  };
  return cloud;
}

async function setup(t) {
  const cloud = fakeCloud();
  const store = newStore();
  const expired = { listDevices: async () => { throw new Error('Tuya: IoT Core service subscription has expired.'); } };
  const driver = new TuyaDriver({ cloud: expired, smartLife: new SmartLife({ store, http: cloud.http }), store, listen: () => () => {} });
  const home = new Home({ store, drivers: { tuya: driver } });
  home.start();
  t.after(() => home.stop());
  const agent = request.agent(createApp({ store, home }));
  await agent.post('/api/setup').send({ pin: '246810' });
  return { cloud, store, driver, home, agent };
}

test('cifra e assina exatamente como o kit oficial da Tuya', () => {
  // Valores gerados com o tuya-device-sharing-sdk 0.2.15.
  const requestId = '11111111-2222-3333-4444-555555555555';
  const { hash, secret } = keysFor(requestId, 'refresh-1');
  assert.deepEqual([hash, secret], ['7f9d0d43a80bd66dc1a2553e3cf6e4e0', '41d09a863abd625b']);
  const query = encrypt({ homeId: '42' }, secret, 'ABCDEFGHJKMN');
  assert.equal(query, 'QUJDREVGR0hKS01O0i+OwU/zKHEjPJ7gA+danRTHq9qJOMjt17BBrH/SsA==');
  assert.equal(signature(hash, { 'X-appKey': 'app', 'X-requestId': requestId, 'X-sid': '', 'X-time': '1700000000000', 'X-token': 'acc' }, query), 'dc92b3d8dd67fad1300b8bc048b71bd600fb4f04e86397428432ee9cb5be16f4');
  assert.deepEqual(decrypt(query, secret), { homeId: '42' });
});

test('entra pelo QR Code, mesmo com o projeto da Tuya vencido, e guarda a chave local', async t => {
  const { cloud, store, agent } = await setup(t);
  const before = await agent.post('/api/sync').expect(200);
  assert.match(before.body.errors[0], /período gratuito.*Smart Life/);
  const { body } = await agent.post('/api/smart-life').send({ userCode: 'Abc123' }).expect(200);
  assert.match(body.image, /^data:image\/gif;base64,/);
  assert.equal((await agent.get('/api/smart-life').expect(200)).body.linked, false);
  cloud.scanned = true;
  assert.equal((await agent.get('/api/smart-life').expect(200)).body.linked, true);
  assert.deepEqual((await agent.post('/api/sync').expect(200)).body, { total: 1, errors: [] });
  const { body: view } = await agent.get('/api/home');
  assert.deepEqual([view.devices[0].name, view.devices[0].type, view.devices[0].caps], ['Tomada da sala', 'plug', ['power']]);
  assert.deepEqual(store.data.tuya.dev1.props.map(prop => prop.dp), [1, undefined]);
  assert.equal(store.data.tuya.dev1.key, '0123456789abcdef');
  for (const secret of ['0123456789abcdef', 'acc-1', 'ref-1']) assert.equal(JSON.stringify(view).includes(secret), false);
});

test('comanda pela internet enquanto o aparelho não aparece na rede local', async t => {
  const { cloud, home, agent } = await setup(t);
  await agent.post('/api/smart-life').send({ userCode: 'Abc123' });
  cloud.scanned = true;
  await agent.get('/api/smart-life');
  await agent.post('/api/sync');
  await agent.post('/api/devices/tuya:dev1/command').send({ power: false }).expect(200);
  assert.deepEqual(cloud.commands, [['/v1.1/m/thing/dev1/commands', { commands: [{ code: 'switch_1', value: false }] }]]);
  assert.equal(home.states.get('tuya:dev1').power, false);
});

test('renova o acesso vencido uma vez só', async t => {
  const { cloud, store, driver } = await setup(t);
  store.data.tuya = { dev1: { props: [] } };
  store.data.smartLife = { endpoint: 'https://apigw.exemplo.com', access: 'acc-1', refresh: 'ref-1', expiresAt: 0 }; // formato antigo
  driver.smartLife = new SmartLife({ store, http: cloud.http });
  await Promise.all([driver.smartLife.states(['dev1']), driver.smartLife.states(['dev1'])]);
  assert.equal(cloud.renewals, 1);
  assert.equal(store.data.smartLife[0].refresh, 'ref-2');
});

test('explica código errado e QR Code que não existe mais', async t => {
  const { agent } = await setup(t);
  assert.match((await agent.post('/api/smart-life').send({ userCode: 'errado' }).expect(400)).body.error, /recusou/);
  await agent.post('/api/smart-life').send({ userCode: 'a b' }).expect(400);
  await agent.get('/api/smart-life').expect(410);
});

test('junta os aparelhos de duas contas e desconecta uma sem afetar a outra', async t => {
  const { cloud, store, home, driver, agent } = await setup(t);
  const second = fakeCloud();
  Object.assign(second, { scanned: true, access: 'acc-b', refresh: 'ref-b' });
  cloud.scanned = true;
  const login = async (uid, name, source) => {
    // Cada conta responde por um endereço próprio; o login é o mesmo para as duas.
    driver.smartLife.http = async (address, options) => {
      const token = options?.headers?.['X-token'];
      const target = token ? (token === 'acc-b' ? second : cloud) : source;
      const response = await target.http(address, options);
      if (token || options?.method === 'POST') return response;
      const body = await response.json();
      return { ...response, json: async () => ({ ...body, result: { ...body.result, uid, username: name } }) };
    };
    await agent.post('/api/smart-life').send({ userCode: 'Abc123' }).expect(200);
    await agent.get('/api/smart-life').expect(200);
  };
  await login('u1', 'Smart Life', cloud);
  await login('u2', 'Ekaza', second);
  const [first, other] = driver.smartLife.accounts;
  other.listDevices = async () => [{ id: 'dev2', name: 'Luz do quarto', category: 'kg', local_key: 'fedcba9876543210' }];
  other.properties = async () => [{ code: 'switch_1', dp: 1, spec: {} }];
  assert.equal(first.session.name, 'Smart Life');
  await agent.post('/api/sync').expect(200);
  assert.deepEqual(home.view().devices.map(device => device.name), ['Tomada da sala', 'Luz do quarto']);
  assert.deepEqual(home.view().integrations.tuya.accounts, [{ id: 'u1', name: 'Smart Life', devices: 1 }, { id: 'u2', name: 'Ekaza', devices: 1 }]);
  await agent.delete('/api/smart-life/u2').expect(200);
  assert.deepEqual(store.data.smartLife.map(session => session.id), ['u1']);
  await agent.post('/api/devices/tuya:dev1/command').send({ power: false }).expect(200);
});

test('esquece o aparelho que saiu da conta', async t => {
  const { cloud, store, driver, agent } = await setup(t);
  cloud.scanned = true;
  await agent.post('/api/smart-life').send({ userCode: 'Abc123' }).expect(200);
  await agent.get('/api/smart-life').expect(200);
  store.data.tuya.antigo = { key: '0123456789abcdef', props: [] };
  await agent.post('/api/sync').expect(200);
  assert.equal(store.data.tuya.antigo, undefined);
  assert.equal(driver.status.total, 1);
});
