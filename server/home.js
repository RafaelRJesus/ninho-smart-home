import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { AppError } from './errors.js';
import { parseCommand } from './commands.js';

const TYPES = ['light', 'plug', 'usb', 'usbc', 'switch', 'ac', 'tv', 'camera'];
const WALLS = ['n', 's', 'e', 'w'];
const NAME_TYPES = [[/\b(usb[-\s]?c|type[-\s]?c|tipo[-\s]?c)\b/i, 'usbc'], [/\busb\b/i, 'usb'], [/interruptor|interrup/i, 'switch']];
const typeFromName = name => NAME_TYPES.find(([pattern]) => pattern.test(name))?.[1] || null;
const LIMITS = { brightness: [0, 100], volume: [0, 100], temperature: [16, 30], warmth: [0, 100], color: [0, 360] };
const text = (value, label, max = 40) => {
  const clean = String(value ?? '').trim();
  if (!clean || clean.length > max) throw new AppError(`${label}: use de 1 a ${max} caracteres.`);
  return clean;
};
const number = (value, label, min, max) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new AppError(`${label} deve ficar entre ${min} e ${max}.`);
  return Math.round(value * 100) / 100;
};

/** A casa: junta os drivers, o estado ao vivo de cada aparelho, a planta e as cenas. */
export class Home extends EventEmitter {
  constructor({ store, drivers }) {
    super();
    this.setMaxListeners(0);
    this.store = store;
    this.drivers = drivers;
    this.states = new Map();
  }

  get data() { return this.store.data; }

  start() {
    for (const driver of Object.values(this.drivers)) driver.start((id, state) => this.setState(id, state));
    this.timer = setInterval(() => this.runSchedule(new Date()), 15_000);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    Object.values(this.drivers).forEach(driver => driver.stop());
  }

  setState(id, patch) {
    const current = this.states.get(id) || { online: false };
    const next = { ...current, ...patch };
    if (JSON.stringify(next) === JSON.stringify(current) && this.states.has(id)) return;
    this.states.set(id, next);
    this.emit('event', { type: 'state', id, state: next });
  }

  view() {
    const rooms = new Map(this.data.rooms.map(room => [room.id, room.name]));
    return {
      rooms: this.data.rooms,
      devices: this.data.devices.map(({ id, provider, externalId, name, type, caps, roomId, x, y, wall, hidden }) => ({
        id, provider, externalId: externalId || null, name, type, caps, roomId, room: rooms.get(roomId) || null, x, y, wall: wall || null, hidden, state: this.states.get(id) || { online: false },
      })),
      scenes: this.data.scenes,
      localOnly: Boolean(this.data.localOnly),
      integrations: Object.fromEntries(Object.entries(this.drivers).map(([id, driver]) => [id, driver.status])),
    };
  }

  changed() {
    this.store.save();
    this.emit('event', { type: 'home' });
  }

  /** Procura aparelhos novos sem perder nome, tipo e posição já escolhidos. */
  async sync() {
    const errors = [];
    for (const [provider, driver] of Object.entries(this.drivers)) {
      if (!driver.status.configured) continue;
      try {
        const found = await driver.discover();
        const known = new Map(this.data.devices.map(device => [device.id, device]));
        const foundIds = new Set(found.map(device => device.id));
        this.data.devices = [
          ...this.data.devices.filter(device => device.provider !== provider || foundIds.has(device.id))
            .map(device => (foundIds.has(device.id) ? { ...device, caps: found.find(item => item.id === device.id).caps } : device)),
          ...found.filter(device => !known.has(device.id)).map(device => ({ ...device, roomId: null, x: null, y: null, wall: null, hidden: false })),
        ];
        driver.refresh();
      } catch (error) {
        errors.push(error.message);
      }
    }
    const ids = new Set(this.data.devices.map(device => device.id));
    this.data.scenes = this.data.scenes.map(scene => ({ ...scene, actions: scene.actions.filter(action => ids.has(action.deviceId)) }));
    this.changed();
    return { total: this.data.devices.length, errors };
  }

  device(id) {
    const device = this.data.devices.find(item => item.id === id);
    if (!device) throw new AppError('Aparelho não encontrado.', 404);
    return device;
  }

  validateControls(device, input) {
    const entries = Object.entries(input && typeof input === 'object' ? input : {});
    if (!entries.length) throw new AppError('Informe o que mudar no aparelho.');
    return Object.fromEntries(entries.map(([control, value]) => {
      if (!device.caps.includes(control)) throw new AppError(`${device.name} não tem o controle ${control}.`);
      if (LIMITS[control]) return [control, number(value, control, ...LIMITS[control])];
      if (control === 'mode') return [control, text(value, 'Modo', 20)];
      if (typeof value !== 'boolean') throw new AppError(`${control} deve ser verdadeiro ou falso.`);
      return [control, value];
    }));
  }

  async command(id, input) {
    const device = this.device(id);
    const controls = this.validateControls(device, input);
    try {
      await this.drivers[device.provider].send(device, controls);
    } catch (error) {
      console.error(`Comando falhou em ${device.name}: ${error.message}`);
      if (error instanceof AppError) throw error;
      throw new AppError(`${device.name} não respondeu.`, 502);
    }
    this.setState(id, controls);
    return this.states.get(id);
  }

  /** Aparelho com controle remoto (canais, setas, aplicativos). */
  remoteOf(id) {
    const device = this.device(id);
    const driver = this.drivers[device.provider];
    if (!driver.remote) throw new AppError(`${device.name} não tem controle remoto.`);
    return { device, driver };
  }

  async remote(id, input) {
    const { device, driver } = this.remoteOf(id);
    await driver.remote(device, input || {});
  }

  apps(id) {
    const { device, driver } = this.remoteOf(id);
    return driver.apps(device);
  }

  /** Executa vários comandos ao mesmo tempo e conta o que deu certo. */
  async runAll(actions) {
    const results = await Promise.allSettled(actions.map(({ deviceId, controls }) => this.command(deviceId, controls)));
    const failed = results.flatMap((result, index) => (result.status === 'rejected' ? [this.data.devices.find(device => device.id === actions[index].deviceId)?.name || 'Aparelho'] : []));
    return { done: actions.length - failed.length, failed };
  }

  async say(input) {
    const phrase = text(input, 'Comando', 200);
    const rooms = new Map(this.data.rooms.map(room => [room.id, room.name]));
    const visible = this.data.devices.filter(device => !device.hidden).map(device => ({ ...device, room: rooms.get(device.roomId) }));
    const { targets, controls } = parseCommand(phrase, visible);
    if (!targets.length) return { reply: 'Não entendi. Tente "apagar as luzes da sala" ou "ar do quarto em 22 graus".', done: 0, failed: [] };
    const result = await this.runAll(targets.map(device => ({ deviceId: device.id, controls })));
    const names = targets.length <= 2 ? targets.map(device => device.name).join(' e ') : `${result.done} aparelhos`;
    return { ...result, reply: result.failed.length ? `Sem resposta de: ${result.failed.join(', ')}.` : `Pronto: ${names}.` };
  }

  camera() {
    if (!this.drivers.camera) throw new AppError('Câmeras não estão disponíveis aqui.', 400);
    return this.drivers.camera;
  }

  hue() { if (!this.drivers.hue) throw new AppError('Hue não está disponível aqui.', 400); return this.drivers.hue; }
  async pairHue(input = {}) { const status = await this.hue().pair(input.ip); await this.sync(); return status; }
  async forgetHue() { this.hue().forget(); await this.sync(); }

  async addCamera(input = {}) { const cam = this.camera().add(input); await this.sync(); return cam; }
  async removeCamera(id) { this.camera().remove(id); await this.sync(); }
  cameraStream(id, req, res) { this.camera().stream(id, req, res); }

  setNetwork(input = {}) {
    if (input.localOnly !== undefined) this.data.localOnly = Boolean(input.localOnly);
    this.changed();
  }

  updateDevice(id, input = {}) {
    const device = this.device(id);
    const patch = {};
    if (input.name !== undefined) patch.name = text(input.name, 'Nome');
    if (input.type !== undefined) {
      if (!TYPES.includes(input.type)) throw new AppError('Tipo de aparelho inválido.');
      patch.type = input.type;
    } else if (patch.name && device.type === 'plug') {
      // A Tuya não diz o que é cada saída; deduz pelo nome que a pessoa deu.
      const guessed = typeFromName(patch.name);
      if (guessed) patch.type = guessed;
    }
    if (input.hidden !== undefined) patch.hidden = Boolean(input.hidden);
    Object.assign(device, patch);
    this.changed();
  }

  savePlan({ rooms, places } = {}) {
    if (!Array.isArray(rooms) || !Array.isArray(places) || rooms.length > 60) throw new AppError('Planta inválida.');
    const cleanRooms = rooms.map(room => ({
      id: /^[\w-]{1,60}$/.test(room.id) ? room.id : crypto.randomUUID(),
      name: text(room.name, 'Nome do cômodo'),
      x: number(room.x, 'Posição', 0, 100), y: number(room.y, 'Posição', 0, 100),
      w: number(room.w, 'Largura', 0.5, 50), h: number(room.h, 'Comprimento', 0.5, 50),
    }));
    const roomIds = new Set(cleanRooms.map(room => room.id));
    if (roomIds.size !== cleanRooms.length) throw new AppError('Há cômodos repetidos na planta.');
    const cleanPlaces = new Map(places.map(place => {
      this.device(place.id);
      if (!roomIds.has(place.roomId)) return [place.id, { roomId: null, x: null, y: null, wall: null }];
      return [place.id, { roomId: place.roomId, x: number(place.x, 'Posição', 0, 150), y: number(place.y, 'Posição', 0, 150), wall: WALLS.includes(place.wall) ? place.wall : null }];
    }));
    this.data.rooms = cleanRooms;
    for (const device of this.data.devices) Object.assign(device, cleanPlaces.get(device.id) || (roomIds.has(device.roomId) ? {} : { roomId: null, x: null, y: null, wall: null }));
    this.changed();
  }

  saveScene(input = {}, id) {
    if (!Array.isArray(input.actions) || !input.actions.length) throw new AppError('Escolha pelo menos um aparelho para a cena.');
    const scene = {
      id: id || crypto.randomUUID(),
      name: text(input.name, 'Nome da cena'),
      actions: input.actions.map(action => ({ deviceId: action.deviceId, controls: this.validateControls(this.device(action.deviceId), action.controls) })),
      time: null, days: [],
    };
    if (input.time) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) throw new AppError('Horário inválido.');
      const days = [...new Set(input.days)].filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
      if (!days.length) throw new AppError('Escolha pelo menos um dia da semana.');
      Object.assign(scene, { time: input.time, days });
    }
    const index = this.data.scenes.findIndex(item => item.id === id);
    if (id && index < 0) throw new AppError('Cena não encontrada.', 404);
    if (id) this.data.scenes[index] = scene; else this.data.scenes.push(scene);
    this.changed();
    return scene;
  }

  deleteScene(id) {
    this.data.scenes = this.data.scenes.filter(scene => scene.id !== id);
    this.changed();
  }

  runScene(id) {
    const scene = this.data.scenes.find(item => item.id === id);
    if (!scene) throw new AppError('Cena não encontrada.', 404);
    return this.runAll(scene.actions);
  }

  runSchedule(now) {
    const minute = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const stamp = `${now.toDateString()} ${minute}`;
    if (this.lastSchedule === stamp) return;
    this.lastSchedule = stamp;
    for (const scene of this.data.scenes) {
      if (scene.time === minute && scene.days.includes(now.getDay())) this.runAll(scene.actions);
    }
  }
}
