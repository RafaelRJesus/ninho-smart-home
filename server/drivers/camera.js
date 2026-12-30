import crypto from 'node:crypto';
import { spawn as nodeSpawn, spawnSync } from 'node:child_process';
import { AppError } from '../errors.js';

const text = (value, label, max = 60) => {
  const clean = String(value ?? '').trim();
  if (!clean || clean.length > max) throw new AppError(`${label} inválido.`);
  return clean;
};

/** Câmeras Intelbras Mibo (e outras RTSP/ONVIF): mostra a imagem ao vivo pela rede de casa. */
export class CameraDriver {
  constructor({ store, spawn = nodeSpawn, check = true }) {
    Object.assign(this, { store, spawn });
    this.hasFfmpeg = check ? spawnSync('ffmpeg', ['-version']).status === 0 : true;
  }

  get list() { this.store.data.cameras ??= []; return this.store.data.cameras; }
  get status() { return { configured: this.list.length > 0, ffmpeg: this.hasFfmpeg, cameras: this.list.map(({ id, name }) => ({ id, name })) }; }

  add(input = {}) {
    const cam = {
      id: crypto.randomUUID(),
      name: text(input.name, 'Nome'),
      ip: text(input.ip, 'Endereço IP', 60),
      key: text(input.key, 'Chave de acesso', 80),
      channel: Number(input.channel) >= 1 ? Math.floor(Number(input.channel)) : 1,
      stream: input.stream === 'main' ? 'main' : 'sub',
    };
    this.list.push(cam);
    this.store.save();
    return cam;
  }

  remove(id) {
    this.store.data.cameras = this.list.filter(cam => cam.id !== id);
    this.store.save();
  }

  // Padrão das Mibo (OEM Dahua): login admin, senha = chave de acesso, ONVIF ligado no app.
  url(cam) {
    return `rtsp://admin:${encodeURIComponent(cam.key)}@${cam.ip}:554/cam/realmonitor?channel=${cam.channel}&subtype=${cam.stream === 'main' ? 0 : 1}&unicast=true&proto=Onvif`;
  }

  args(cam) {
    return ['-nostdin', '-rtsp_transport', 'tcp', '-i', this.url(cam), '-an', '-f', 'mpjpeg', '-q:v', '6', '-r', '8', 'pipe:1'];
  }

  async discover() {
    return this.list.map(cam => ({ id: `cam:${cam.id}`, provider: 'camera', externalId: cam.id, name: cam.name, type: 'camera', caps: [] }));
  }

  start() {}
  stop() {}
  async refresh() {}
  async send() { throw new AppError('Câmera não liga nem desliga pelo Ninho.'); }

  /** Converte o RTSP em MJPEG e manda para o navegador enquanto a aba fica aberta. */
  stream(id, req, res) {
    const cam = this.list.find(item => item.id === id);
    if (!cam) throw new AppError('Câmera não encontrada.', 404);
    const ff = this.spawn('ffmpeg', this.args(cam), { stdio: ['ignore', 'pipe', 'ignore'] });
    const kill = () => { try { ff.kill('SIGKILL'); } catch { /* já encerrou */ } };
    const fail = (status, message) => { if (!res.headersSent) res.status(status).json({ error: message }); kill(); };
    const timer = setTimeout(() => fail(504, 'A câmera não respondeu. Confira o IP, a chave e se o ONVIF está ligado.'), 12_000);
    ff.on('error', error => { clearTimeout(timer); fail(502, error.code === 'ENOENT' ? 'O ffmpeg não está instalado no computador.' : 'Falha ao abrir a câmera.'); });
    ff.stdout.once('data', chunk => {
      clearTimeout(timer);
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace;boundary=ffmpeg', 'Cache-Control': 'no-cache, private', Connection: 'close' });
      res.write(chunk);
      ff.stdout.pipe(res);
    });
    ff.on('exit', () => { try { res.end(); } catch { /* já fechou */ } });
    req.on('close', kill);
  }
}
