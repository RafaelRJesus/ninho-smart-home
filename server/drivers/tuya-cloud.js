import crypto from 'node:crypto';

const HOSTS = {
  us: 'https://openapi.tuyaus.com',
  eu: 'https://openapi.tuyaeu.com',
  cn: 'https://openapi.tuyacn.com',
  in: 'https://openapi.tuyain.com',
};

/** Cliente mínimo da nuvem Tuya. No dia a dia ela só é usada quando o aparelho não responde pela rede local. */
export class TuyaCloud {
  constructor({ accessId, accessSecret, region = 'us' }) {
    this.id = accessId;
    this.secret = accessSecret;
    this.host = HOSTS[region.toLowerCase()] || HOSTS.us;
    this.token = '';
    this.expiresAt = 0;
  }

  async request(method, path, body, withToken = true) {
    if (withToken) await this.ensureToken();
    const payload = body === undefined ? '' : JSON.stringify(body);
    const token = withToken ? this.token : '';
    const t = Date.now().toString();
    const nonce = crypto.randomUUID().replaceAll('-', '');
    const bodyHash = crypto.createHash('sha256').update(payload).digest('hex');
    const sign = crypto.createHmac('sha256', this.secret)
      .update(`${this.id}${token}${t}${nonce}${method}\n${bodyHash}\n\n${path}`).digest('hex').toUpperCase();
    const response = await fetch(this.host + path, {
      method,
      body: payload || undefined,
      signal: AbortSignal.timeout(8000),
      headers: {
        client_id: this.id, sign, t, nonce, sign_method: 'HMAC-SHA256',
        ...(token && { access_token: token }),
        ...(payload && { 'Content-Type': 'application/json' }),
      },
    });
    const data = await response.json();
    if (!data.success) throw new Error(`Tuya: ${data.msg || response.status}`);
    return data.result;
  }

  async ensureToken() {
    if (Date.now() < this.expiresAt) return;
    this.refreshing ??= this.request('GET', '/v1.0/token?grant_type=1', undefined, false)
      .then(result => {
        this.token = result.access_token;
        this.expiresAt = Date.now() + Math.max(60, result.expire_time - 120) * 1000;
      })
      .finally(() => { this.refreshing = null; });
    await this.refreshing;
  }

  async listDevices() {
    const devices = [];
    let last = '';
    for (;;) {
      const result = await this.request('GET', `/v2.0/cloud/thing/device?${last ? `last_id=${encodeURIComponent(last)}&` : ''}page_size=20`);
      const page = Array.isArray(result) ? result : result?.list || result?.devices || [];
      devices.push(...page);
      if (page.length < 20) return devices;
      last = page.at(-1).id;
    }
  }

  /** O "thing model" traz o número de cada ponto de dados (DP), que o controle local exige. */
  async properties(deviceId) {
    try {
      const result = await this.request('GET', `/v2.0/cloud/thing/${deviceId}/model`);
      const model = typeof result.model === 'string' ? JSON.parse(result.model) : result.model;
      return model.services.flatMap(service => service.properties || [])
        .map(item => ({ code: item.code, dp: item.abilityId, spec: item.typeSpec || {} }));
    } catch {
      const result = await this.request('GET', `/v1.0/devices/${deviceId}/functions`);
      return (result.functions || []).map(item => ({ code: item.code, spec: JSON.parse(item.values || '{}') }));
    }
  }

  async states(ids) {
    const states = new Map();
    for (const id of ids) {
      const { online } = await this.request('GET', `/v1.0/devices/${id}`);
      const status = await this.request('GET', `/v1.0/devices/${id}/status`);
      states.set(id, { online: online !== false, values: Object.fromEntries(status.map(item => [item.code, item.value])) });
    }
    return states;
  }

  send(deviceId, commands) { return this.request('POST', `/v1.0/devices/${deviceId}/commands`, { commands }); }
}
