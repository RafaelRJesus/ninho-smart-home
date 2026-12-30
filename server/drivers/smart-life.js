import crypto from 'node:crypto';
import { AppError } from '../errors.js';

const LOGIN = 'https://apigw.iotbing.com/v1.0/m/life/home-assistant/qrcode/tokens';
// Registro público do Home Assistant na Tuya. É ele que permite entrar com o Smart Life sem projeto
// de desenvolvedor. Se a Tuya bloquear esse uso, os aparelhos com chave já salva seguem funcionando na rede local.
const CLIENT_ID = 'HA_3y9q4ak7g4ephrvke';
const SCHEMA = 'haauthorize';
const LOGIN_MS = 3 * 60_000;

const parse = value => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value) || {}; } catch { return {}; }
};

/** Mesmo formato de assinatura e cifra do tuya-device-sharing-sdk (MIT). */
export function keysFor(requestId, refreshToken) {
  const hash = crypto.createHash('md5').update(requestId + refreshToken).digest('hex');
  return { hash, secret: crypto.createHmac('sha256', requestId).update(hash).digest('hex').slice(0, 16) };
}

export function encrypt(data, secret, nonce = crypto.randomBytes(9).toString('base64url')) {
  const cipher = crypto.createCipheriv('aes-128-gcm', secret, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return Buffer.from(nonce).toString('base64') + body.toString('base64');
}

export function decrypt(text, secret) {
  const data = Buffer.from(text, 'base64');
  const decipher = crypto.createDecipheriv('aes-128-gcm', secret, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
  try { return JSON.parse(plain); } catch { return plain; }
}

export function signature(hash, headers, query = '', body = '') {
  const text = ['X-appKey', 'X-requestId', 'X-sid', 'X-time', 'X-token'].filter(name => headers[name]).map(name => `${name}=${headers[name]}`).join('||');
  return crypto.createHmac('sha256', hash).update(text + query + body).digest('hex');
}

/** Conta do Smart Life: lista os aparelhos, traz as chaves e serve de reserva pela internet. */
export class SmartLife {
  constructor({ store, http = fetch }) {
    Object.assign(this, { store, http });
    this.pending = null;
  }

  get session() { return this.store.data.smartLife; }
  get linked() { return Boolean(this.session); }

  async askLogin(userCode) {
    const code = String(userCode || '').trim();
    if (!/^[A-Za-z0-9]{4,24}$/.test(code)) throw new AppError('Digite o código do usuário que aparece no Smart Life.');
    const data = await this.fetchJson(`${LOGIN}?${new URLSearchParams({ clientid: CLIENT_ID, usercode: code, schema: SCHEMA })}`, { method: 'POST' });
    if (!data.success) throw new AppError(`A Tuya recusou o código do usuário: ${data.msg || 'sem detalhes'}.`);
    this.pending = { code, token: data.result.qrcode, until: Date.now() + LOGIN_MS };
    return `tuyaSmart--qrLogin?token=${this.pending.token}`;
  }

  /** Verdadeiro quando a pessoa já confirmou no celular. */
  async checkLogin() {
    const { pending } = this;
    if (!pending || pending.until < Date.now()) throw new AppError('O QR Code expirou. Gere outro.', 410);
    const data = await this.fetchJson(`${LOGIN}/${encodeURIComponent(pending.token)}?${new URLSearchParams({ clientid: CLIENT_ID, usercode: pending.code })}`);
    if (!data.success || !data.result?.access_token) return false;
    if (this.pending !== pending) return this.linked;
    this.pending = null;
    const { access_token: access, refresh_token: refresh, expire_time: seconds, endpoint } = data.result;
    this.store.data.smartLife = { endpoint, access, refresh, expiresAt: data.t + seconds * 1000 };
    this.store.save();
    return true;
  }

  forget() {
    this.pending = null;
    this.store.data.smartLife = null;
    this.store.save();
  }

  async fetchJson(url, options = {}) {
    let response;
    try {
      response = await this.http(url, { signal: AbortSignal.timeout(10_000), ...options });
    } catch {
      throw new AppError('Sem contato com a Tuya. Confira a internet.', 502);
    }
    const data = await response.json().catch(() => null);
    if (!data) throw new AppError(`A Tuya respondeu ${response.status}.`, 502);
    return data;
  }

  async request(method, path, { params, body } = {}) {
    if (!this.session) throw new Error('Smart Life não conectado.');
    if (this.session.expiresAt - 60_000 < Date.now()) await this.renew();
    return (await this.call(method, path, { params, body })).result;
  }

  async call(method, path, { params, body } = {}) {
    const { endpoint, access, refresh } = this.session;
    const requestId = crypto.randomUUID();
    const { hash, secret } = keysFor(requestId, refresh);
    const query = params ? encrypt(params, secret) : '';
    const payload = body ? encrypt(body, secret) : '';
    const headers = { 'X-appKey': CLIENT_ID, 'X-requestId': requestId, 'X-sid': '', 'X-time': String(Date.now()), 'X-token': access };
    headers['X-sign'] = signature(hash, headers, query, payload);
    const data = await this.fetchJson(endpoint + path + (query && `?${new URLSearchParams({ encdata: query })}`), {
      method,
      headers: { ...headers, ...(payload && { 'Content-Type': 'application/json' }) },
      body: payload ? JSON.stringify({ encdata: payload }) : undefined,
    });
    if (!data.success) throw new Error(`Smart Life: ${data.msg || data.code}`);
    return { t: data.t, result: typeof data.result === 'string' && data.result ? decrypt(data.result, secret) : data.result };
  }

  renew() {
    this.renewing ??= this.call('GET', `/v1.0/m/token/${this.session.refresh}`)
      .then(({ t, result }) => {
        Object.assign(this.session, { access: result.accessToken, refresh: result.refreshToken, expiresAt: t + result.expireTime * 1000 });
        this.store.save();
      })
      .catch(error => { throw error instanceof AppError ? error : new Error('O acesso ao Smart Life venceu. Leia o QR Code de novo em Ajustes.'); })
      .finally(() => { this.renewing = null; });
    return this.renewing;
  }

  async listDevices() {
    const devices = new Map();
    for (const home of await this.request('GET', '/v1.0/m/life/users/homes') || []) {
      const items = await this.request('GET', '/v1.0/m/life/ha/home/devices', { params: { homeId: String(home.ownerId) } });
      for (const item of items || []) devices.set(item.id, item);
    }
    return [...devices.values()];
  }

  /** Códigos e números de cada ponto de dados (DP), que o controle local exige. */
  async properties(id) {
    const result = await this.request('GET', `/v1.0/m/life/devices/${id}/status`).catch(() => null);
    const local = (result?.dpStatusRelationDTOS || []).map(entry => ({
      code: entry.statusCode || entry.dpCode, spec: parse(entry.valueDesc), ...(entry.supportLocal && { dp: entry.dpId }),
    }));
    if (local.length) return local;
    const { functions = [] } = await this.request('GET', `/v1.1/m/life/${id}/specifications`);
    return functions.map(item => ({ code: item.code, spec: parse(item.values) }));
  }

  /** Estado de vários aparelhos em uma consulta só. */
  async states(ids) {
    const states = new Map();
    for (let start = 0; start < ids.length; start += 20) {
      const items = await this.request('GET', '/v1.0/m/life/ha/devices/detail', { params: { devIds: ids.slice(start, start + 20).join(',') } });
      for (const item of items || []) states.set(item.id, { online: item.online !== false, values: Object.fromEntries((item.status || []).map(entry => [entry.code, entry.value])) });
    }
    return states;
  }

  send(id, commands) { return this.request('POST', `/v1.1/m/thing/${id}/commands`, { body: { commands } }); }
}
