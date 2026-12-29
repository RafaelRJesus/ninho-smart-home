import crypto from 'node:crypto';
import { AppError } from './errors.js';

const SESSION_DAYS = 180;
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Um único PIN para a casa. A sessão fica em cookie assinado, para o tablet não pedir PIN todo dia. */
export class Auth {
  constructor(store) {
    this.store = store;
    this.failures = 0;
    this.lockedUntil = 0;
  }

  get configured() { return Boolean(this.store.data.auth); }

  setup(pin) {
    if (this.configured) throw new AppError('O PIN da casa já foi criado.', 409);
    if (!/^\d{6,12}$/.test(String(pin))) throw new AppError('Use um PIN de 6 a 12 números.');
    const salt = crypto.randomBytes(16).toString('hex');
    this.store.data.auth = { salt, hash: hashPin(String(pin), salt), secret: crypto.randomBytes(32).toString('hex') };
    this.store.save();
  }

  login(pin) {
    if (Date.now() < this.lockedUntil) throw new AppError('Muitas tentativas. Espere um minuto e tente de novo.', 429);
    const auth = this.store.data.auth;
    if (!auth) throw new AppError('Crie o PIN da casa primeiro.', 409);
    if (same(hashPin(String(pin ?? ''), auth.salt), auth.hash)) { this.failures = 0; return; }
    this.failures += 1;
    if (this.failures >= MAX_FAILURES) { this.failures = 0; this.lockedUntil = Date.now() + LOCK_MS; }
    throw new AppError('PIN incorreto.', 401);
  }

  sign(expires) {
    return crypto.createHmac('sha256', this.store.data.auth.secret).update(String(expires)).digest('hex');
  }

  open(req, res) {
    const maxAge = SESSION_DAYS * 86_400_000;
    const expires = Date.now() + maxAge;
    res.cookie('ninho', `${expires}.${this.sign(expires)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge });
  }

  valid(req) {
    if (!this.configured) return false;
    const [, value = ''] = /(?:^|;\s*)ninho=([^;]+)/.exec(req.headers.cookie || '') || [];
    const [expires, signature = ''] = value.split('.');
    return Number(expires) > Date.now() && same(signature, this.sign(expires));
  }
}
