const DEVICES = [
  { name: 'Luz da sala', type: 'light', caps: ['power', 'brightness'], state: { power: true, brightness: 80 } },
  { name: 'TV da sala', type: 'tv', caps: ['power', 'volume', 'mute'], state: { power: true, volume: 18, mute: false } },
  { name: 'Ar da sala', type: 'ac', caps: ['power', 'temperature', 'mode'], state: { power: false, temperature: 23, ambient: 27, mode: 'cool', modes: ['auto', 'cool', 'dry', 'wind', 'heat'] } },
  { name: 'Luz da cozinha', type: 'light', caps: ['power'], state: { power: false } },
  { name: 'Cafeteira', type: 'plug', caps: ['power'], state: { power: false } },
  { name: 'Luz do quarto', type: 'light', caps: ['power'], state: { power: true } },
  { name: 'Ar do quarto', type: 'ac', caps: ['power', 'temperature', 'mode'], state: { power: true, temperature: 22, ambient: 24, mode: 'cool', modes: ['auto', 'cool', 'dry', 'wind', 'heat'] } },
  { name: 'Luz do banheiro', type: 'light', caps: ['power'], state: { power: false } },
].map((device, index) => ({ ...device, id: `demo:${index + 1}`, provider: 'demo', externalId: String(index + 1) }));

const ROOMS = [
  { id: 'sala', name: 'Sala', x: 0, y: 0, w: 5, h: 4 },
  { id: 'cozinha', name: 'Cozinha', x: 5, y: 0, w: 3, h: 4 },
  { id: 'quarto', name: 'Quarto', x: 0, y: 4, w: 4.5, h: 3.5 },
  { id: 'banheiro', name: 'Banheiro', x: 4.5, y: 4, w: 3.5, h: 3.5 },
];
const PLACES = [['sala', 2.5, 2], ['sala', 0.5, 2.8], ['sala', 3.8, 0.5], ['cozinha', 6.5, 1.8], ['cozinha', 7.5, 3.3], ['quarto', 2.2, 5.8], ['quarto', 0.6, 4.6], ['banheiro', 6.2, 5.8]];

/** Casa de mentira para ver o app funcionando sem aparelhos: npm run demo. */
export class DemoDriver {
  status = { configured: true, error: null };

  seed(data) {
    if (data.devices.length) return;
    data.rooms = ROOMS;
    data.devices = DEVICES.map(({ state: _state, ...device }, index) => ({ ...device, roomId: PLACES[index][0], x: PLACES[index][1], y: PLACES[index][2], hidden: false }));
  }

  async discover() { return DEVICES.map(({ state: _state, ...device }) => device); }
  start(onState) { DEVICES.forEach(device => onState(device.id, { online: true, via: 'demo', ...device.state })); }
  stop() {}
  async refresh() {}
  async send() {}
}
