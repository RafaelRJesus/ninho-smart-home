import { AppError } from '../errors.js';

const API = 'https://api.smartthings.com';
const SCOPE = 'r:devices:* w:devices:* x:devices:*';
const POLL_MS = 20_000;
const KEEP_ALIVE_MS = 12 * 3_600_000; // o refresh token vence em ~30 dias sem uso

const has = (item, capability) => item.components?.find(part => part.id === 'main')?.capabilities.some(entry => entry.id === capability);

export function describe(item) {
  const caps = [];
  if (has(item, 'switch')) caps.push('power');
  if (has(item, 'thermostatCoolingSetpoint')) caps.push('temperature');
  if (has(item, 'airConditionerMode')) caps.push('mode');
  if (has(item, 'switchLevel')) caps.push('brightness');
  if (has(item, 'audioVolume')) caps.push('volume');
  if (has(item, 'audioMute')) caps.push('mute');
  if (!caps.length) return null;
  const type = caps.includes('mode') ? 'ac' : caps.includes('volume') ? 'tv' : caps.includes('brightness') ? 'light' : 'plug';
  return { id: `smartthings:${item.deviceId}`, provider: 'smartthings', externalId: item.deviceId, name: item.label || item.name, type, caps };
}

export function decode(status) {
  const main = status.components?.main || {};
  const value = (capability, attribute) => main[capability]?.[attribute]?.value ?? undefined;
  const power = value('switch', 'switch');
  const mute = value('audioMute', 'mute');
  const state = {
    power: power && power === 'on',
    temperature: value('thermostatCoolingSetpoint', 'coolingSetpoint'),
    ambient: value('temperatureMeasurement', 'temperature'),
    mode: value('airConditionerMode', 'airConditionerMode'),
    modes: value('airConditionerMode', 'supportedAcModes'),
    brightness: value('switchLevel', 'level'),
    volume: value('audioVolume', 'volume'),
    mute: mute && mute === 'muted',
  };
  return Object.fromEntries(Object.entries(state).filter(([, entry]) => entry !== undefined));
}

const COMMANDS = {
  power: value => ({ capability: 'switch', command: value ? 'on' : 'off' }),
  temperature: value => ({ capability: 'thermostatCoolingSetpoint', command: 'setCoolingSetpoint', arguments: [value] }),
  mode: value => ({ capability: 'airConditionerMode', command: 'setAirConditionerMode', arguments: [value] }),
  brightness: value => ({ capability: 'switchLevel', command: 'setLevel', arguments: [value] }),
  volume: value => ({ capability: 'audioVolume', command: 'setVolume', arguments: [value] }),
  mute: value => ({ capability: 'audioMute', command: value ? 'mute' : 'unmute' }),
};

/** Samsung (TV, ar-condicionado etc.) pela API oficial do SmartThings. */
export class SmartThingsDriver {
  constructor({ clientId, clientSecret, redirectUri, token, store, http = fetch }) {
    Object.assign(this, { clientId, clientSecret, redirectUri, staticToken: token, store, http });
    this.error = null;
  }

  get status() {
    return { configured: Boolean(this.staticToken || (this.clientId && this.clientSecret)), linked: this.linked, error: this.error };
  }

  get linked() { return Boolean(this.staticToken || this.store.data.smartthings); }

  authorizeUrl() {
    if (!this.clientId) throw new AppError('Preencha SMARTTHINGS_CLIENT_ID e SMARTTHINGS_CLIENT_SECRET no arquivo .env.');
    return `${API}/oauth/authorize?${new URLSearchParams({ client_id: this.clientId, response_type: 'code', redirect_uri: this.redirectUri, scope: SCOPE })}`;
  }

  /** Aceita o código puro, o endereço da página ou o JSON que ela mostra. */
  async link(text) {
    const input = String(text || '').trim();
    const code = /[?&]code=([\w-]+)/.exec(input)?.[1] || /"code"\s*:\s*"([\w-]+)"/.exec(input)?.[1] || (/^[\w-]+$/.test(input) ? input : null);
    if (!code) throw new AppError('Não encontrei o código. Cole o endereço completo da página que abriu depois de autorizar.');
    try {
      await this.requestToken({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri });
    } catch (error) {
      throw new AppError(`A Samsung recusou o código: ${error.message}`);
    }
  }

  async requestToken(fields) {
    const response = await this.http(`${API}/oauth/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ client_id: this.clientId, ...fields }).toString(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || `erro ${response.status}`);
    // Cada renovação invalida o refresh token anterior, por isso grava na hora.
    this.store.data.smartthings = { access: data.access_token, refresh: data.refresh_token, expiresAt: Date.now() + (data.expires_in - 300) * 1000 };
    this.store.save();
    this.error = null;
  }

  renew() {
    this.renewing ??= this.requestToken({ grant_type: 'refresh_token', refresh_token: this.store.data.smartthings.refresh })
      .catch(error => { throw new Error(`Reconecte a Samsung em Ajustes (${error.message}).`); })
      .finally(() => { this.renewing = null; });
    return this.renewing;
  }

  async request(path, body, retry = true) {
    if (!this.linked) throw new Error('Samsung ainda não conectada.');
    if (!this.staticToken && Date.now() >= this.store.data.smartthings.expiresAt) await this.renew();
    const response = await this.http(path.startsWith('http') ? path : `${API}/v1${path}`, {
      method: body ? 'POST' : 'GET',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${this.staticToken || this.store.data.smartthings.access}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401 && retry && !this.staticToken) { await this.renew(); return this.request(path, body, false); }
    if (!response.ok) throw new Error(response.status === 401 ? 'Token da Samsung vencido.' : `SmartThings respondeu ${response.status}.`);
    return response.json();
  }

  async discover() {
    if (!this.linked) return [];
    try {
      const items = [];
      let next = '/devices';
      while (next) {
        const page = await this.request(next);
        items.push(...page.items);
        next = page._links?.next?.href;
      }
      this.error = null;
      return items.map(describe).filter(Boolean);
    } catch (error) {
      this.error = error.message;
      throw error;
    }
  }

  start(onState) {
    this.onState = onState;
    this.refresh();
    this.timers = [
      setInterval(() => this.refresh(), POLL_MS),
      setInterval(() => { if (this.store.data.smartthings) this.renew().catch(error => { this.error = error.message; }); }, KEEP_ALIVE_MS),
    ];
    this.timers.forEach(timer => timer.unref());
  }

  stop() { this.timers?.forEach(clearInterval); }

  async refresh() {
    if (!this.linked) return;
    await Promise.all(this.store.data.devices.filter(device => device.provider === 'smartthings').map(async device => {
      const started = Date.now();
      try {
        const [status, health] = await Promise.all([
          this.request(`/devices/${device.externalId}/status`),
          this.request(`/devices/${device.externalId}/health`).catch(() => null),
        ]);
        this.error = null;
        // Uma leitura iniciada antes do último comando traria o valor antigo de volta.
        if ((this.sentAt?.get(device.id) || 0) > started) return;
        this.onState(device.id, { online: health?.state !== 'OFFLINE', via: 'nuvem', ...decode(status) });
      } catch (error) {
        this.error = error.message;
      }
    }));
  }

  async send(device, controls) {
    const commands = Object.entries(controls).map(([control, value]) => ({ component: 'main', ...COMMANDS[control](value) }));
    await this.request(`/devices/${device.externalId}/commands`, { commands });
    this.sentAt ??= new Map();
    this.sentAt.set(device.id, Date.now());
    setTimeout(() => this.refresh(), 3000).unref();
  }
}
