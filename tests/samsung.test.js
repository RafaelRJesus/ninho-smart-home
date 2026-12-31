import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { WebSocketServer } from 'ws';
import { SamsungDriver } from '../server/drivers/samsung.js';
import { Home } from '../server/home.js';
import { newStore } from './helpers.js';

const listen = server => new Promise(resolve => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

/** TV falsa: responde às três portas de uma Samsung de verdade. */
async function fakeTv(t, { answer = 'allow', upnp = true, model = {} } = {}) {
  const tv = { power: 'on', reachable: true, volume: 12, mute: 0, keys: [], tokens: [], opened: [], woken: 0 };
  const installed = ['11101200001', '3201908019022'];
  const info = http.createServer((req, res) => {
    if (!tv.reachable) { res.destroy(); return; }
    const app = /applications\/(\w+)/.exec(req.url)?.[1];
    if (app) {
      if (!installed.includes(app)) { res.writeHead(404).end('{}'); return; }
      if (req.method === 'POST') tv.opened.push(app);
      res.end('{"ok":true}');
      return;
    }
    res.end(JSON.stringify({ device: { type: 'Samsung SmartTV', name: 'TV da sala', modelName: 'UN50', duid: 'uuid:1', wifiMac: 'a0:d0:5b:00:00:01', TokenAuthSupport: 'true', PowerState: tv.power, ...model } }));
  });
  const sound = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    if (!upnp) { res.writeHead(404).end(); return; }
    const action = /#(\w+)/.exec(req.headers.soapaction)[1];
    if (action === 'SetVolume') tv.volume = Number(/<DesiredVolume>(\d+)/.exec(body)[1]);
    if (action === 'SetMute') tv.mute = Number(/<DesiredMute>(\d+)/.exec(body)[1]);
    res.end(action === 'GetVolume' ? `<CurrentVolume>${tv.volume}</CurrentVolume>` : `<CurrentMute>${tv.mute}</CurrentMute>`);
  });
  const remote = http.createServer();
  const sockets = new WebSocketServer({ server: remote });
  sockets.on('connection', (socket, req) => {
    const token = new URL(req.url, 'http://tv').searchParams.get('token');
    tv.tokens.push(token);
    if (answer === 'allow') socket.send(JSON.stringify({ event: 'ms.channel.connect', data: token ? {} : { token: '555' } }));
    if (answer === 'deny') socket.send(JSON.stringify({ event: 'ms.channel.unauthorized' }));
    socket.on('message', data => {
      const { Cmd, DataOfCmd } = JSON.parse(data).params;
      tv.keys.push(`${Cmd} ${DataOfCmd}`);
      if (DataOfCmd === 'KEY_POWER' && Cmd !== 'Release') tv.power = tv.power === 'on' ? 'standby' : 'on';
    });
  });
  const ports = { info: await listen(info), upnp: await listen(sound), remote: await listen(remote) };
  const store = newStore();
  const driver = new SamsungDriver({
    store, ports, secure: false, search: async () => ['127.0.0.1'],
    wakeUp: () => { tv.woken += 1; if (tv.canWake) { tv.reachable = true; tv.power = 'on'; } },
    times: { allow: 300, turnOn: 700, step: 20, settle: 100, key: 5 },
  });
  const home = new Home({ store, drivers: { samsung: driver } });
  home.start();
  t.after(() => { home.stop(); sockets.clients.forEach(socket => socket.terminate()); [info, sound, remote].forEach(server => { server.closeAllConnections(); server.close(); }); });
  return { tv, driver, home, store };
}
const ID = 'samsung:uuid:1';

test('encontra a TV, pede permissão uma vez e guarda a autorização', async t => {
  const { tv, driver, home, store } = await fakeTv(t);
  assert.deepEqual(await driver.find(), [{ ip: '127.0.0.1', name: 'TV da sala', model: 'UN50', paired: false }]);
  await driver.pair('127.0.0.1');
  await home.sync();
  await driver.refresh();
  assert.equal(store.data.samsung['uuid:1'].token, '555');
  assert.deepEqual(home.view().devices[0].caps, ['power', 'volume', 'mute']);
  assert.deepEqual(home.states.get(ID), { online: true, via: 'local', power: true, volume: 12, mute: false });
  await home.command(ID, { power: false });
  assert.deepEqual(tv.tokens, [null, '555']);
  assert.equal(JSON.stringify(home.view()).includes('555'), false);
});

test('desligar uma TV já desligada não a liga por engano', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  tv.power = 'standby';
  await home.command(ID, { power: false });
  assert.deepEqual(tv.keys, []);
});

test('liga pela tecla em espera e por Wake-on-LAN quando está fora da rede', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  tv.power = 'standby';
  await home.command(ID, { power: true });
  assert.deepEqual([tv.power, tv.keys], ['on', ['Click KEY_POWER']]);
  assert.ok(tv.woken >= 1); // dispara Wake-on-LAN mesmo em espera, para acordar a The Frame
  const before = tv.woken;
  Object.assign(tv, { reachable: false, canWake: true });
  await home.command(ID, { power: true });
  assert.ok(tv.woken > before);
});

test('avisa qual ajuste falta quando a TV não acorda', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  tv.reachable = false;
  await assert.rejects(home.command(ID, { power: true }), /Ligar com dispositivo móvel/);
});

test('muda volume e mudo', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  await home.command(ID, { volume: 25, mute: true });
  assert.deepEqual([tv.volume, tv.mute], [25, 1]);
});

test('sem UPnP oferece só ligar e desligar; na The Frame segura a tecla', async t => {
  const { tv, driver, home } = await fakeTv(t, { upnp: false, model: { FrameTVSupport: 'true' } });
  await driver.pair('127.0.0.1');
  await home.sync();
  assert.deepEqual(home.view().devices[0].caps, ['power']);
  await home.command(ID, { power: false });
  assert.deepEqual(tv.keys, ['Press KEY_POWER', 'Release KEY_POWER']);
});

test('explica recusa, falta de resposta e endereço inválido', async t => {
  const denied = await fakeTv(t, { answer: 'deny' });
  await assert.rejects(denied.driver.pair('127.0.0.1'), /recusou/);
  const silent = await fakeTv(t, { answer: 'none' });
  await assert.rejects(silent.driver.pair('127.0.0.1'), /Permitir/);
  await assert.rejects(silent.driver.pair('8.8.8.8'), /IP da TV/);
  assert.deepEqual(silent.store.data.samsung, {});
});

test('desconectar remove a TV da casa', async t => {
  const { driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  driver.forget('uuid:1');
  await home.sync();
  assert.equal(home.view().devices.length, 0);
});

test('troca de canal e navega usando uma única conexão, na ordem certa', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  await Promise.all([home.remote(ID, { channel: '12' }), home.remote(ID, { key: 'channelUp' }), home.remote(ID, { key: 'ok' })]);
  await new Promise(resolve => { setTimeout(resolve, 30); });
  assert.deepEqual(tv.keys, ['Click KEY_1', 'Click KEY_2', 'Click KEY_ENTER', 'Click KEY_CHUP', 'Click KEY_ENTER']);
  assert.equal(tv.tokens.length, 2);
});

test('lista só os aplicativos instalados e abre o escolhido', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  assert.deepEqual(await home.apps(ID), [{ id: '11101200001', name: 'Netflix' }, { id: '3201908019022', name: 'Globoplay' }]);
  await home.remote(ID, { app: '3201908019022' });
  assert.deepEqual(tv.opened, ['3201908019022']);
});

test('recusa tecla, canal e aplicativo inválidos, e pede para ligar a TV', async t => {
  const { tv, driver, home } = await fakeTv(t);
  await driver.pair('127.0.0.1');
  await home.sync();
  for (const input of [{}, { key: 'KEY_POWER' }, { key: 'constructor' }, { channel: '1a' }, { app: '../x' }]) await assert.rejects(home.remote(ID, input), /desconhecid|número/);
  tv.power = 'standby';
  await assert.rejects(home.remote(ID, { key: 'ok' }), /Ligue a TV/);
  tv.power = 'on';
  await home.remote(ID, { key: 'ok' });
  assert.equal(tv.keys.length, 1);
});
