import net from 'node:net';
import WebSocket from 'ws';
import { AppError } from '../errors.js';
import { searchNetwork, wake } from './samsung-discovery.js';
import { APPS, KEYS } from './samsung-remote.js';

const NAME = Buffer.from('Ninho').toString('base64'); // a TV guarda a permissão por este nome
const RENDERING = 'urn:schemas-upnp-org:service:RenderingControl:1';
const POLL_MS = 10_000;
const SEARCH_MS = 5 * 60_000;
const IDLE_MS = 30_000;
const APPS_MS = 10 * 60_000;
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const isPrivate = ip => net.isIPv4(ip) && /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

/**
 * TV Samsung (Tizen, 2016 em diante) direto pela rede de casa, sem conta nem nuvem.
 * Liga/desliga pelo mesmo canal do controle remoto; volume e mudo por UPnP.
 */
export class SamsungDriver {
  constructor({ store, search = searchNetwork, wakeUp = wake, ports = {}, secure = true, times = {} }) {
    Object.assign(this, { store, search, wakeUp, secure });
    this.ports = { info: 8001, remote: 8002, upnp: 9197, ...ports };
    this.times = { allow: 40_000, turnOn: 20_000, step: 1500, settle: 8000, key: 250, ...times };
    this.error = null;
    this.sessions = new Map(); // canal do controle remoto, mantido aberto enquanto está em uso
    this.appLists = new Map();
    this.holdUntil = new Map(); // logo após um comando, a TV ainda responde com o estado antigo
  }

  get known() { this.store.data.samsung ??= {}; return this.store.data.samsung; }

  get status() {
    return { configured: true, error: this.error, tvs: Object.entries(this.known).map(([id, tv]) => ({ id, name: tv.name, model: tv.model })) };
  }

  async info(ip) {
    try {
      const response = await fetch(`http://${ip}:${this.ports.info}/api/v2/`, { signal: AbortSignal.timeout(2500) });
      const { device } = await response.json();
      return device?.type === 'Samsung SmartTV' ? { ...device, on: (device.PowerState || 'on') === 'on' } : null;
    } catch {
      return null; // desligada ou fora da rede
    }
  }

  /** TVs ligadas que estão na rede agora. */
  async find() {
    const answers = await Promise.all((await this.search()).map(async ip => ({ ip, info: await this.info(ip) })));
    return answers.filter(({ info }) => info).map(({ ip, info }) => ({ ip, name: info.name, model: info.modelName, paired: Boolean(this.known[info.duid || info.id]) }));
  }

  /** Mostra o pedido "Permitir" na tela da TV e guarda a autorização. */
  async pair(address) {
    const ip = String(address || '').trim();
    if (!isPrivate(ip)) throw new AppError('Digite o IP da TV na sua rede, como 192.168.0.20.');
    const info = await this.info(ip);
    if (!info) throw new AppError('Nenhuma TV Samsung respondeu nesse endereço. Confira se ela está ligada e na mesma rede.', 502);
    const tv = { ip, name: info.name, model: info.modelName, mac: info.wifiMac, frame: info.FrameTVSupport === 'true', needsToken: info.TokenAuthSupport === 'true' };
    const { socket, token } = await this.connect(tv, this.times.allow);
    socket.close();
    const id = info.duid || info.id;
    this.known[id] = { ...tv, token, sound: (await this.sound(ip, 'GetVolume')) !== null };
    this.error = null;
    this.store.save();
    return id;
  }

  forget(id) {
    this.closeSession(id);
    this.appLists.delete(id);
    delete this.known[id];
  }

  async discover() {
    return Object.entries(this.known).map(([id, tv]) => ({
      id: `samsung:${id}`, provider: 'samsung', externalId: id, name: tv.name.slice(0, 40), type: 'tv', caps: tv.sound ? ['power', 'volume', 'mute'] : ['power'],
    }));
  }

  start(onState) {
    this.onState = onState;
    this.refresh();
    this.timers = [setInterval(() => this.refresh(), POLL_MS), setInterval(() => this.relocate(), SEARCH_MS)];
    this.timers.forEach(timer => timer.unref());
  }

  stop() {
    this.timers?.forEach(clearInterval);
    [...this.sessions.keys()].forEach(id => this.closeSession(id));
  }

  /** O roteador pode trocar o IP da TV: procura de novo e reconhece pelo identificador. */
  async relocate() {
    if (!Object.keys(this.known).length) return;
    for (const ip of await this.search()) {
      const info = await this.info(ip);
      const tv = info && this.known[info.duid || info.id];
      if (tv && tv.ip !== ip) { tv.ip = ip; this.store.save(); }
    }
  }

  async refresh() {
    await Promise.all(Object.entries(this.known).map(async ([id, tv]) => {
      const key = `samsung:${id}`;
      const info = await this.info(tv.ip);
      const state = { online: true, via: 'local', power: Boolean(info?.on) };
      if (!info?.on) this.closeSession(id);
      if (info?.on && tv.sound) {
        const [volume, mute] = await Promise.all([this.sound(tv.ip, 'GetVolume'), this.sound(tv.ip, 'GetMute')]);
        if (volume !== null) state.volume = volume;
        if (mute !== null) state.mute = mute === 1;
      }
      if ((this.holdUntil.get(key) || 0) < Date.now() && this.known[id]) this.onState?.(key, state);
    }));
  }

  /** Volume e mudo por UPnP. Devolve o número lido, ou null se a TV não aceitar. */
  async sound(ip, action, value) {
    const field = action.slice(3);
    const desired = value === undefined ? '' : `<Desired${field}>${value}</Desired${field}>`;
    try {
      const response = await fetch(`http://${ip}:${this.ports.upnp}/upnp/control/RenderingControl1`, {
        method: 'POST',
        signal: AbortSignal.timeout(2500),
        headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${RENDERING}#${action}"` },
        body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${RENDERING}"><InstanceID>0</InstanceID><Channel>Master</Channel>${desired}</u:${action}></s:Body></s:Envelope>`,
      });
      const text = await response.text();
      if (!response.ok) return null;
      if (value !== undefined) return value;
      const read = new RegExp(`<Current${field}>(\\d+)<`).exec(text)?.[1];
      return read === undefined ? null : Number(read);
    } catch {
      return null;
    }
  }

  /** Abre o canal do controle remoto e espera a TV aceitar. */
  connect(tv, waitMs = 5000) {
    const secure = tv.needsToken && this.secure;
    const port = tv.needsToken ? this.ports.remote : this.ports.info;
    const url = `${secure ? 'wss' : 'ws'}://${tv.ip}:${port}/api/v2/channels/samsung.remote.control?name=${NAME}${tv.token ? `&token=${encodeURIComponent(tv.token)}` : ''}`;
    return new Promise((resolve, reject) => {
      // O certificado da TV é assinado por ela mesma, então não há como validá-lo.
      const socket = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 5000 });
      const fail = message => { clearTimeout(timer); socket.terminate(); reject(new AppError(message, 502)); };
      const timer = setTimeout(() => fail('A TV não respondeu ao pedido. Tente de novo e escolha Permitir na tela dela.'), waitMs);
      socket.on('error', () => fail('Não consegui abrir o controle da TV.'));
      socket.on('close', () => fail('A TV fechou a conexão.'));
      socket.on('message', data => {
        let message;
        try { message = JSON.parse(data); } catch { return; }
        if (message.event === 'ms.channel.unauthorized') fail('A TV recusou o Ninho. Libere em Gerenciador de conexão de dispositivos, nos ajustes da TV, e conecte de novo.');
        if (message.event === 'ms.channel.timeOut') fail('O pedido na tela da TV expirou. Tente de novo.');
        if (message.event === 'ms.channel.connect') {
          clearTimeout(timer);
          resolve({ socket, token: message.data?.token ? String(message.data.token) : tv.token });
        }
      });
    });
  }

  tv(device) {
    const tv = this.known[device.externalId];
    if (!tv) throw new AppError('Conecte a TV de novo em Ajustes.');
    return tv;
  }

  async requireOn(tv) {
    if (!(await this.info(tv.ip))?.on) throw new AppError('Ligue a TV primeiro.', 409);
  }

  /** Reaproveita o canal aberto, para a resposta ao toque ser imediata. */
  session(id, tv) {
    let session = this.sessions.get(id);
    if (!session) {
      session = { queue: Promise.resolve() };
      session.ready = this.requireOn(tv).then(() => this.connect(tv)).then(({ socket, token }) => {
        if (token !== tv.token) { tv.token = token; this.store.save(); }
        session.socket = socket;
        if (this.sessions.get(id) !== session) socket.close();
        socket.on('close', () => { if (this.sessions.get(id) === session) this.closeSession(id); });
        return socket;
      });
      session.ready.catch(() => { if (this.sessions.get(id) === session) this.sessions.delete(id); });
      this.sessions.set(id, session);
    }
    clearTimeout(session.timer);
    session.timer = setTimeout(() => this.closeSession(id), IDLE_MS);
    session.timer.unref();
    return session;
  }

  closeSession(id) {
    const session = this.sessions.get(id);
    this.sessions.delete(id);
    clearTimeout(session?.timer);
    session?.socket?.close();
  }

  /** Envia teclas em ordem, com intervalo: a TV perde toques colados demais. */
  press(id, tv, keys) {
    const session = this.session(id, tv);
    const work = session.queue.then(async () => {
      const socket = await session.ready;
      for (const key of keys) {
        if (socket.readyState !== WebSocket.OPEN) throw new AppError('A TV fechou a conexão. Tente de novo.', 502);
        socket.send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' } }));
        await pause(this.times.key);
      }
    });
    session.queue = work.catch(() => {});
    return work;
  }

  async remote(device, { key, channel, app }) {
    const tv = this.tv(device);
    if (key !== undefined) {
      if (!Object.hasOwn(KEYS, key)) throw new AppError('Tecla desconhecida.');
      return this.press(device.externalId, tv, [KEYS[key]]);
    }
    if (channel !== undefined) {
      if (!/^\d{1,4}$/.test(String(channel))) throw new AppError('Digite o número do canal.');
      return this.press(device.externalId, tv, [...[...String(channel)].map(digit => `KEY_${digit}`), 'KEY_ENTER']);
    }
    if (!APPS.some(([, ...ids]) => ids.includes(app))) throw new AppError('Aplicativo desconhecido.');
    await this.requireOn(tv);
    const response = await this.application(tv.ip, app, 'POST');
    if (!response) throw new AppError('A TV não abriu o aplicativo.', 502);
    return undefined;
  }

  /** Aplicativos conhecidos que estão instalados nesta TV. */
  async apps(device) {
    const tv = this.tv(device);
    const cached = this.appLists.get(device.externalId);
    if (cached && cached.until > Date.now()) return cached.list;
    await this.requireOn(tv);
    const list = [];
    for (const [name, ...ids] of APPS) {
      for (const id of ids) {
        if (await this.application(tv.ip, id)) { list.push({ id, name }); break; }
      }
    }
    if (list.length) this.appLists.set(device.externalId, { list, until: Date.now() + APPS_MS });
    return list;
  }

  async application(ip, id, method = 'GET') {
    try {
      const response = await fetch(`http://${ip}:${this.ports.info}/api/v2/applications/${id}`, { method, signal: AbortSignal.timeout(method === 'POST' ? 8000 : 2500) });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }

  async pressPower(tv, hold) {
    const { socket, token } = await this.connect(tv);
    if (token !== tv.token) { tv.token = token; this.store.save(); }
    const send = command => socket.send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: command, DataOfCmd: 'KEY_POWER', Option: 'false', TypeOfRemote: 'SendRemoteKey' } }));
    if (hold) { send('Press'); await pause(3000); send('Release'); } else send('Click');
    await pause(400); // fechar cedo demais faz a TV ignorar a tecla
    socket.close();
  }

  async turnOn(tv) {
    const limit = Date.now() + this.times.turnOn;
    let pressed = false;
    while (Date.now() < limit) {
      const info = await this.info(tv.ip);
      if (info?.on) return;
      if (tv.mac) this.wakeUp(tv.mac, tv.ip); // acorda pela rede (Wake-on-LAN)
      // na The Frame o toque curto só abre o modo arte; segura a tecla para ligar de verdade
      if (info && !pressed) { pressed = true; await this.pressPower(tv, tv.frame); }
      await pause(this.times.step);
    }
    throw new AppError('A TV não ligou pela rede. Ative "Ligar com dispositivo móvel" nos ajustes de rede dela.', 502);
  }

  async send(device, { power, volume, mute }) {
    const tv = this.tv(device);
    if (power !== undefined) this.closeSession(device.externalId);
    this.holdUntil.set(device.id, Infinity);
    try {
      if (power === true) await this.turnOn(tv);
      // KEY_POWER alterna: só pode ser enviada se a TV estiver mesmo ligada. Na The Frame, o toque curto só abre o modo arte.
      if (power === false && (await this.info(tv.ip))?.on) await this.pressPower(tv, tv.frame);
      if (volume !== undefined && (await this.sound(tv.ip, 'SetVolume', volume)) === null) throw new Error('volume recusado');
      if (mute !== undefined && (await this.sound(tv.ip, 'SetMute', mute ? 1 : 0)) === null) throw new Error('mudo recusado');
      this.holdUntil.set(device.id, Date.now() + (power === undefined ? 1000 : this.times.settle));
    } catch (error) {
      this.holdUntil.delete(device.id);
      throw error;
    }
  }
}
