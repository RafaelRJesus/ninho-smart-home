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

async function fetchJson(http, url, options = {}) {
  let response;
  try {
    response = await http(url, { signal: AbortSignal.timeout(10_000), ...options });
  } catch {
    throw new AppError('Sem contato com a Tuya. Confira a internet.', 502);
  }
  const data = await response.json().catch(() => null);
  if (!data) throw new AppError(`A Tuya respondeu ${response.status}.`, 502);
  return data;
}

/** Uma conta conectada: lista os aparelhos, traz as chaves e serve de reserva pela internet. */
class Account {
  constructor({ session, store, http }) { Object.assign(this, { session, store, http }); }

  async request(method, path, { params, body } = {}) {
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
    const data = await fetchJson(this.http, endpoint + path + (query && `?${new URLSearchParams({ encdata: query })}`), {
      method,
      headers: { ...headers, ...(payload && { 'Content-Type': 'application/json' }) },
      body: payload ? JSON.stringify({ encdata: payload }) : undefined,
    });
    if (!data.success) throw new Error(`Tuya: ${data.msg || data.code}`);
    return { t: data.t, result: typeof data.result === 'string' && data.result ? decrypt(data.result, secret) : data.result };
  }

  renew() {
    this.renewing ??= this.call('GET', `/v1.0/m/token/${this.session.refresh}`)
      .then(({ t, result }) => {
        Object.assign(this.session, { access: result.accessToken, refresh: result.refreshToken, expiresAt: t + result.expireTime * 1000 });
        this.store.save();
      })
      .catch(error => { throw error instanceof AppError ? error : new Error(`O acesso da conta ${this.session.name} venceu. Desconecte e leia o QR Code de novo em Ajustes.`); })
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

/** Todas as contas conectadas por QR Code, vistas pelo driver como uma nuvem só. */
export class SmartLife {
  constructor({ store, http = fetch }) {
    Object.assign(this, { store, http });
    this.pending = null;
    // Versões anteriores guardavam uma conta só.
    const saved = store.data.smartLife;
    if (saved && !Array.isArray(saved)) store.data.smartLife = [{ id: 'conta-1', name: 'Conta 1', devices: Object.keys(store.data.tuya), ...saved }];
    this.accounts = this.sessions.map(session => this.accountFor(session));
  }

  get sessions() { this.store.data.smartLife ??= []; return this.store.data.smartLife; }
  get linked() { return this.accounts.length > 0; }
  get summary() { return this.sessions.map(({ id, name, devices }) => ({ id, name, devices: devices.length })); }

  accountFor(session) { return new Account({ session, store: this.store, http: this.http }); }

  accountOf(id) {
    const account = this.accounts.find(({ session }) => session.devices.includes(id));
    if (!account) throw new Error('A conta deste aparelho não está conectada.');
    return account;
  }

  async askLogin(userCode) {
    const code = String(userCode || '').trim();
    if (!/^[A-Za-z0-9]{4,24}$/.test(code)) throw new AppError('Digite o código do usuário que aparece no aplicativo.');
    const data = await fetchJson(this.http, `${LOGIN}?${new URLSearchParams({ clientid: CLIENT_ID, usercode: code, schema: SCHEMA })}`, { method: 'POST' });
    if (!data.success) throw new AppError(`A Tuya recusou o código do usuário: ${data.msg || 'sem detalhes'}.`);
    this.pending = { code, token: data.result.qrcode, until: Date.now() + LOGIN_MS };
    return `tuyaSmart--qrLogin?token=${this.pending.token}`;
  }

  /** Verdadeiro quando a pessoa já confirmou no celular. */
  async checkLogin() {
    const { pending } = this;
    if (!pending || pending.until < Date.now()) throw new AppError('O QR Code expirou. Gere outro.', 410);
    const { success, t, result } = await fetchJson(this.http, `${LOGIN}/${encodeURIComponent(pending.token)}?${new URLSearchParams({ clientid: CLIENT_ID, usercode: pending.code })}`);
    if (!success || !result?.access_token) return false;
    if (this.pending !== pending) return true;
    this.pending = null;
    const id = String(result.uid);
    const session = {
      id, name: result.username || `Conta ${this.sessions.length + 1}`, endpoint: result.endpoint, devices: [],
      access: result.access_token, refresh: result.refresh_token, expiresAt: t + result.expire_time * 1000,
    };
    this.store.data.smartLife = [...this.sessions.filter(item => item.id !== id), session];
    this.accounts = this.sessions.map(item => this.accountFor(item));
    this.store.save();
    return true;
  }

  forget(id) {
    this.store.data.smartLife = this.sessions.filter(session => session.id !== id);
    this.accounts = this.accounts.filter(({ session }) => session.id !== id);
    this.store.save();
  }

  async listDevices() {
    const lists = await Promise.all(this.accounts.map(account => account.listDevices()));
    lists.forEach((items, index) => { this.accounts[index].session.devices = items.map(item => item.id); });
    return [...new Map(lists.flat().map(item => [item.id, item])).values()];
  }

  /** O problema de uma conta não esconde o estado dos aparelhos das outras. */
  async states(ids) {
    const results = await Promise.allSettled(this.accounts.map(account => {
      const own = ids.filter(id => account.session.devices.includes(id));
      return own.length ? account.states(own) : new Map();
    }));
    const failed = results.find(result => result.status === 'rejected');
    if (failed && results.every(result => result.status === 'rejected')) throw failed.reason;
    return new Map(results.flatMap(result => (result.status === 'fulfilled' ? [...result.value] : [])));
  }

  async properties(id) { return this.accountOf(id).properties(id); }
  async send(id, commands) { return this.accountOf(id).send(id, commands); }
}
