import https from 'node:https';
import { AppError } from '../errors.js';

// A ponte Hue usa certificado próprio na rede local; aceitamos só nela.
const insecure = new https.Agent({ rejectUnauthorized: false });

// Limites de temperatura de cor das lâmpadas Hue (mired): 153 = fria, 454 = quente.
const MIREK_COOL = 153;
const MIREK_WARM = 454;
const warmthToMirek = warmth => Math.max(MIREK_COOL, Math.min(MIREK_WARM, Math.round(MIREK_WARM - (Math.max(0, Math.min(100, warmth)) / 100) * (MIREK_WARM - MIREK_COOL))));
const mirekToWarmth = mirek => Math.max(0, Math.min(100, Math.round(((MIREK_WARM - mirek) / (MIREK_WARM - MIREK_COOL)) * 100)));

// Converte um matiz (0–360, cor cheia) para as coordenadas xy que a ponte Hue usa.
function hueToXy(hueDeg) {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  const gamma = v => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
  const [R, G, B] = [gamma(r), gamma(g), gamma(b)];
  const X = R * 0.4124 + G * 0.3576 + B * 0.1805;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = R * 0.0193 + G * 0.1192 + B * 0.9505;
  const sum = X + Y + Z || 1;
  return { x: Number((X / sum).toFixed(4)), y: Number((Y / sum).toFixed(4)) };
}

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
      ...(light.color_temperature?.mirek ? { warmth: mirekToWarmth(light.color_temperature.mirek) } : {}),
    };
  }

  async discover() {
    if (!this.config.key) return [];
    return (await this.lights()).map(light => {
      const caps = ['power'];
      if (light.dimming) caps.push('brightness');
      if (light.color_temperature) caps.push('warmth');
      if (light.color) caps.push('color');
      return { id: `hue:${light.id}`, provider: 'hue', externalId: light.id, name: light.metadata?.name || 'Luz Hue', type: 'light', caps };
    });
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
    if (controls.warmth !== undefined) body.color_temperature = { mirek: warmthToMirek(controls.warmth) };
    if (controls.color !== undefined) body.color = { xy: hueToXy(controls.color) };
    const response = await this.request(this.config.ip, `/clip/v2/resource/light/${device.externalId}`, { method: 'PUT', key: this.config.key, body });
    if (response?.errors?.length) throw new AppError(`A ponte Hue recusou: ${response.errors[0].description}`);
  }
}
