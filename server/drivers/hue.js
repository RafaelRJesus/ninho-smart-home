import https from 'node:https';
import { AppError } from '../errors.js';

// A ponte Hue usa certificado próprio na rede local; aceitamos só nela.
const insecure = new https.Agent({ rejectUnauthorized: false });

function hueRequest(ip, path, { method = 'GET', key, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['hue-application-key'] = key;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    const req = https.request({ host: ip, path, method, agent: insecure, timeout: 8000, headers }, response => {
      let buffer = '';
      response.on('data', chunk => { buffer += chunk; });
      response.on('end', () => { try { resolve(JSON.parse(buffer)); } catch { reject(new AppError('Resposta inválida da ponte Hue.', 502)); } });
    });
    req.on('timeout', () => { req.destroy(); reject(new AppError('Sem resposta da ponte Hue. Confira o IP e a rede.', 504)); });
    req.on('error', () => reject(new AppError('Não consegui falar com a ponte Hue.', 502)));
    if (data) req.write(data);
    req.end();
  });
}

/** Lâmpadas Philips Hue pela API local da ponte (CLIP v2): liga/desliga e brilho pela rede de casa. */
export class HueDriver {
  constructor({ store, request = hueRequest }) {
    Object.assign(this, { store, request });
  }

  get config() { this.store.data.hue ??= { ip: null, key: null }; return this.store.data.hue; }
  get status() { return { configured: Boolean(this.config.key), bridge: this.config.ip }; }

  /** Pareia com a ponte: a pessoa aperta o botão redondo e isto libera a chave local. */
  async pair(ip) {
    const clean = String(ip ?? '').trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) throw new AppError('Informe o IP da ponte Hue (ex.: 192.168.10.2).');
    const response = await this.request(clean, '/api', { method: 'POST', body: { devicetype: 'ninho#casa', generateclientkey: true } });
    const entry = Array.isArray(response) ? response[0] : response;
    if (entry?.error?.type === 101) throw new AppError('Aperte o botão redondo em cima da ponte Hue e clique em Parear de novo em até 30 segundos.');
    if (!entry?.success?.username) throw new AppError(`A ponte Hue recusou o pareamento${entry?.error?.description ? `: ${entry.error.description}` : '.'}`);
    this.store.data.hue = { ip: clean, key: entry.success.username };
    this.store.save();
    return this.status;
  }

  forget() { this.store.data.hue = { ip: null, key: null }; this.store.save(); }

  async lights() {
    const response = await this.request(this.config.ip, '/clip/v2/resource/light', { key: this.config.key });
    if (response?.errors?.length) throw new AppError(`A ponte Hue respondeu: ${response.errors[0].description}`);
    return response?.data || [];
  }

  stateOf(light) {
    return {
      online: true,
      via: 'local',
      power: Boolean(light.on?.on),
      ...(light.dimming ? { brightness: Math.round(light.dimming.brightness) } : {}),
    };
  }

  async discover() {
    if (!this.config.key) return [];
    return (await this.lights()).map(light => ({
      id: `hue:${light.id}`,
      provider: 'hue',
      externalId: light.id,
      name: light.metadata?.name || 'Luz Hue',
      type: 'light',
      caps: light.dimming ? ['power', 'brightness'] : ['power'],
    }));
  }

  start(onState) { this.onState = onState; }
  stop() {}

  async refresh() {
    if (!this.config.key || !this.onState) return;
    const lights = await this.lights().catch(() => []);
    for (const light of lights) this.onState(`hue:${light.id}`, this.stateOf(light));
  }

  async send(device, controls) {
    const body = {};
    if (controls.power !== undefined) body.on = { on: Boolean(controls.power) };
    if (controls.brightness !== undefined) body.dimming = { brightness: Math.max(1, Math.min(100, controls.brightness)) };
    const response = await this.request(this.config.ip, `/clip/v2/resource/light/${device.externalId}`, { method: 'PUT', key: this.config.key, body });
    if (response?.errors?.length) throw new AppError(`A ponte Hue recusou: ${response.errors[0].description}`);
  }
}
