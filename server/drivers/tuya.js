import TuyAPI from 'tuyapi';
import { listenForDevices } from './tuya-discovery.js';
import { decode, describe, encode } from './tuya-map.js';

const RECONNECT_MS = 15_000;
const CLOUD_POLL_MS = 5 * 60_000; // a cota gratuita da Tuya é mensal: a nuvem é consultada com calma

const explain = ({ message }) => (/subscription has expired/i.test(message) ? 'O período gratuito do projeto na Tuya venceu. Entre com o Smart Life aqui embaixo.' : message);

/** Tuya/Ekaza: fala direto com o aparelho pela rede de casa e usa a nuvem só como reserva. */
export class TuyaDriver {
  constructor({ cloud: project = null, smartLife = null, store, connect = options => new TuyAPI(options), listen = listenForDevices }) {
    Object.assign(this, { project, smartLife, store, connect, listen });
    this.links = new Map(); // id Tuya -> { api, online }
    this.error = null;
  }

  /** O Smart Life tem preferência; o projeto de desenvolvedor (.env) é opcional. */
  get cloud() { return this.smartLife?.linked ? this.smartLife : this.project; }

  get known() { return this.store.data.tuya; }

  get status() {
    return { configured: Boolean(this.cloud), localOnly: Boolean(this.store.data.localOnly), accounts: this.smartLife?.summary || [], error: this.store.data.localOnly ? null : this.error, local: [...this.links.values()].filter(link => link.online).length, total: Object.keys(this.known).length };
  }

  /** Lê a conta na nuvem e guarda chaves e DPs. Depois disso, a casa funciona mesmo sem internet. */
  async discover() {
    if (!this.cloud) return [];
    try {
      const devices = [];
      for (const item of await this.cloud.listDevices()) {
        const props = await this.cloud.properties(item.id).catch(() => this.known[item.id]?.props || []);
        const described = describe(item, props);
        if (!described.length) continue;
        const previous = this.known[item.id];
        const key = item.localKey || item.local_key || previous?.key;
        this.known[item.id] = { ...previous, key, props, sub: Boolean(item.sub) };
        if (previous && previous.key !== key) this.close(item.id); // chave muda quando o aparelho é pareado de novo
        devices.push(...described);
      }
      const found = new Set(devices.map(device => device.externalId));
      for (const id of Object.keys(this.known).filter(known => !found.has(known))) {
        this.close(id);
        delete this.known[id];
      }
      this.error = null;
      return devices;
    } catch (error) {
      this.error = explain(error);
      throw new Error(this.error, { cause: error });
    }
  }

  start(onState) {
    this.onState = onState;
    this.stopListening = this.listen(({ id, ip, version }) => {
      const known = this.known[id];
      if (!known) return;
      if (known.ip !== ip || known.version !== version) {
        Object.assign(known, { ip, version });
        this.store.save();
        this.close(id);
      }
      this.open(id);
    });
    this.refresh();
    this.timers = [
      setInterval(() => Object.keys(this.known).forEach(id => this.open(id)), RECONNECT_MS),
      setInterval(() => this.pollCloud(), CLOUD_POLL_MS),
    ];
    this.timers.forEach(timer => timer.unref());
  }

  stop() {
    this.stopListening?.();
    this.timers?.forEach(clearInterval);
    [...this.links.keys()].forEach(id => this.close(id));
  }

  refresh() {
    Object.keys(this.known).forEach(id => this.open(id));
    return this.pollCloud();
  }

  devicesOf(id) { return this.store.data.devices.filter(device => device.provider === 'tuya' && device.externalId === id); }

  open(id) {
    const { ip, key, version, props, sub } = this.known[id];
    if (this.links.has(id) || sub || !ip || key?.length !== 16 || !props.some(prop => prop.dp)) return;
    const api = this.connect({ id, key, ip, version, issueRefreshOnConnect: false });
    const link = { api, online: false };
    this.links.set(id, link);
    const drop = () => {
      if (this.links.get(id) !== link) return;
      this.links.delete(id);
      if (link.online) this.publish(id, { online: false });
    };
    const receive = data => {
      if (!data?.dps || this.links.get(id) !== link) return;
      const values = Object.fromEntries(props.filter(prop => String(prop.dp) in data.dps).map(prop => [prop.code, data.dps[prop.dp]]));
      for (const device of this.devicesOf(id)) this.onState(device.id, { online: true, via: 'local', ...decode(device, values, props) });
    };
    api.on('connected', () => { link.online = true; this.publish(id, { online: true, via: 'local' }); });
    api.on('disconnected', drop);
    api.on('error', () => { if (!api.isConnected()) drop(); });
    api.on('data', receive);
    api.on('dp-refresh', receive);
    Promise.resolve(api.connect()).catch(drop);
  }

  close(id) {
    const link = this.links.get(id);
    this.links.delete(id);
    link?.api.disconnect();
  }

  publish(id, state) { for (const device of this.devicesOf(id)) this.onState(device.id, state); }

  async pollCloud() {
    const ids = Object.keys(this.known).filter(id => !this.links.get(id)?.online);
    if (this.store.data.localOnly || !this.cloud || !ids.length) return;
    try {
      for (const [id, { online, values }] of await this.cloud.states(ids)) {
        if (this.links.get(id)?.online || !this.known[id]) continue;
        for (const device of this.devicesOf(id)) this.onState?.(device.id, { online, via: 'nuvem', ...decode(device, values, this.known[id].props) });
      }
      this.error = null;
    } catch (error) {
      this.error = explain(error);
    }
  }

  async send(device, controls) {
    const { props } = this.known[device.externalId];
    const commands = encode(device, controls, props);
    const link = this.links.get(device.externalId);
    if (link?.online && commands.every(({ dp }) => dp)) {
      try {
        await link.api.set({ multiple: true, data: Object.fromEntries(commands.map(({ dp, value }) => [dp, value])) });
        return;
      } catch { /* a rede local falhou: tenta pela nuvem */ }
    }
    if (this.store.data.localOnly) throw new Error('Aparelho fora da rede de casa (modo só rede local ligado).');
    if (!this.cloud) throw new Error('Aparelho fora da rede local e nuvem Tuya não configurada.');
    await this.cloud.send(device.externalId, commands.map(({ code, value }) => ({ code, value })));
  }
}
