import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { DemoDriver } from '../server/drivers/demo.js';
import { Home } from '../server/home.js';
import { Store } from '../server/store.js';
import { newStore } from './helpers.js';

async function setup() {
  const store = newStore();
  const demo = new DemoDriver();
  demo.seed(store.data);
  const home = new Home({ store, drivers: { demo } });
  home.start();
  const agent = request.agent(createApp({ store, home }));
  await agent.post('/api/setup').send({ pin: '246810' }).expect(200);
  return { store, demo, home, agent, app: createApp({ store, home }) };
}

test('sem PIN ninguém vê nem controla a casa', async () => {
  const { app, home } = await setup();
  await request(app).get('/api/home').expect(401);
  await request(app).post('/api/devices/demo:1/command').send({ power: false }).expect(401);
  await request(app).get('/api/home').set('Cookie', 'ninho=9999999999999.falso').expect(401);
  await request(app).post('/api/setup').send({ pin: '111111' }).expect(409);
  assert.equal(home.states.get('demo:1').power, true);
});

test('bloqueia por um minuto depois de cinco PINs errados', async () => {
  const { app } = await setup();
  for (let attempt = 0; attempt < 5; attempt += 1) await request(app).post('/api/login').send({ pin: '000000' }).expect(401);
  await request(app).post('/api/login').send({ pin: '246810' }).expect(429);
});

test('comanda um aparelho e recusa valores inválidos', async () => {
  const { agent, home } = await setup();
  await agent.post('/api/devices/demo:3/command').send({ power: true, temperature: 21 }).expect(200);
  assert.equal(home.states.get('demo:3').temperature, 21);
  for (const body of [{}, { temperature: 50 }, { power: 'sim' }, { volume: 10 }]) await agent.post('/api/devices/demo:3/command').send(body).expect(400);
  await agent.post('/api/devices/nada/command').send({ power: true }).expect(404);
});

test('comando que falha não muda o estado', async () => {
  const { agent, demo, home } = await setup();
  demo.send = async () => { throw new Error('caiu'); };
  const { body } = await agent.post('/api/devices/demo:1/command').send({ power: false }).expect(502);
  assert.equal(body.error, 'Luz da sala não respondeu.');
  assert.equal(home.states.get('demo:1').power, true);
});

test('frase em português aciona os aparelhos de verdade', async () => {
  const { agent, demo } = await setup();
  const sent = [];
  demo.send = async (device, controls) => { sent.push([device.name, controls]); };
  const { body } = await agent.post('/api/say').send({ text: 'apagar as luzes da sala' }).expect(200);
  assert.deepEqual(sent, [['Luz da sala', { power: false }]]);
  assert.equal(body.reply, 'Pronto: Luz da sala.');
});

test('cena roda ao tocar e no horário marcado, uma vez por minuto', async () => {
  const { agent, home, demo } = await setup();
  let sent = 0;
  demo.send = async () => { sent += 1; };
  const { body: scene } = await agent.post('/api/scenes').send({ name: 'Boa noite', time: '22:30', days: [1], actions: [{ deviceId: 'demo:1', controls: { power: false } }] }).expect(201);
  await agent.post(`/api/scenes/${scene.id}/run`).expect(200);
  assert.equal(sent, 1);
  home.runSchedule(new Date(2026, 11, 29, 22, 30)); // terça
  assert.equal(sent, 1);
  home.runSchedule(new Date(2026, 11, 28, 22, 30)); // segunda
  home.runSchedule(new Date(2026, 11, 28, 22, 30, 20));
  assert.equal(sent, 2);
});

test('salva a planta, sobrevive a reinício e solta aparelhos de cômodo excluído', async () => {
  const { agent, store } = await setup();
  const rooms = [{ id: 'sala', name: 'Sala grande', x: 0, y: 0, w: 6, h: 4 }];
  await agent.put('/api/plan').send({ rooms, places: [{ id: 'demo:1', roomId: 'sala', x: 1, y: 1 }] }).expect(200);
  const reopened = new Store(store.file.replace(/\/ninho\.json$/, ''));
  assert.equal(reopened.data.rooms[0].name, 'Sala grande');
  assert.equal(reopened.data.devices.find(device => device.id === 'demo:1').x, 1);
  assert.equal(reopened.data.devices.find(device => device.id === 'demo:4').roomId, null);
  await agent.put('/api/plan').send({ rooms: [{ ...rooms[0], w: -1 }], places: [] }).expect(400);
});

test('procurar aparelhos de novo mantém o nome e o lugar escolhidos', async () => {
  const { agent } = await setup();
  await agent.patch('/api/devices/demo:1').send({ name: 'Lustre' }).expect(200);
  await agent.post('/api/sync').expect(200);
  const { body } = await agent.get('/api/home').expect(200);
  const device = body.devices.find(item => item.id === 'demo:1');
  assert.equal(device.name, 'Lustre');
  assert.equal(device.room, 'Sala');
  assert.equal(JSON.stringify(body).includes('hash'), false);
});

test('aceita tipo USB e guarda a parede do aparelho', async () => {
  const { agent, store } = await setup();
  await agent.patch('/api/devices/demo:5').send({ type: 'usb' }).expect(200);
  await agent.patch('/api/devices/demo:5').send({ type: 'xpto' }).expect(400);
  const rooms = [{ id: 'sala', name: 'Sala', x: 0, y: 0, w: 6, h: 4 }];
  await agent.put('/api/plan').send({ rooms, places: [{ id: 'demo:2', roomId: 'sala', x: 3, y: 0.1, wall: 'n' }, { id: 'demo:5', roomId: 'sala', x: 1, y: 2, wall: 'x' }] }).expect(200);
  const { body } = await agent.get('/api/home').expect(200);
  assert.equal(body.devices.find(d => d.id === 'demo:5').type, 'usb');
  assert.equal(body.devices.find(d => d.id === 'demo:2').wall, 'n');
  assert.equal(body.devices.find(d => d.id === 'demo:5').wall, null);
  assert.equal(store.data.devices.find(d => d.id === 'demo:2').wall, 'n');
});

test('renomear uma saída para USB ou Type-C ajusta o ícone sozinho', async () => {
  const { agent } = await setup();
  await agent.patch('/api/devices/demo:5').send({ name: 'Type-C' }).expect(200); // demo:5 é tomada -> usbc
  await agent.patch('/api/devices/demo:4').send({ type: 'plug' }).expect(200); // vira tomada
  await agent.patch('/api/devices/demo:4').send({ name: 'USB' }).expect(200); // tomada -> usb
  await agent.patch('/api/devices/demo:1').send({ name: 'USB lâmpada' }).expect(200); // já é luz: não muda
  const { body } = await agent.get('/api/home').expect(200);
  assert.equal(body.devices.find(d => d.id === 'demo:5').type, 'usbc');
  assert.equal(body.devices.find(d => d.id === 'demo:4').type, 'usb');
  assert.equal(body.devices.find(d => d.id === 'demo:1').type, 'light');
});
