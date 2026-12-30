import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import qrcode from 'qrcode-generator';
import { Auth } from './auth.js';
import { AppError } from './errors.js';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');

export function createApp({ store, home }) {
  const app = express();
  const auth = new Auth(store);
  const api = express.Router();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  api.use(express.json({ limit: '200kb' }));
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get('/session', (req, res) => res.json({ configured: auth.configured, open: auth.valid(req) }));
  api.post('/setup', (req, res) => { auth.setup(req.body?.pin); auth.open(req, res); res.json({ ok: true }); });
  api.post('/login', (req, res) => { auth.login(req.body?.pin); auth.open(req, res); res.json({ ok: true }); });
  api.use((req, _res, next) => next(auth.valid(req) ? undefined : new AppError('Digite o PIN da casa.', 401)));

  api.post('/logout', (_req, res) => { res.clearCookie('ninho'); res.json({ ok: true }); });
  api.get('/home', (_req, res) => res.json(home.view()));
  api.get('/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 2000\n\n');
    const send = event => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    home.on('event', send);
    req.on('close', () => { clearInterval(ping); home.off('event', send); });
  });
  api.post('/sync', async (_req, res) => res.json(await home.sync()));
  api.post('/say', async (req, res) => res.json(await home.say(req.body?.text)));
  api.post('/devices/:id/command', async (req, res) => res.json(await home.command(req.params.id, req.body)));
  api.post('/devices/:id/remote', async (req, res) => { await home.remote(req.params.id, req.body); res.json({ ok: true }); });
  api.get('/devices/:id/apps', async (req, res) => res.json(await home.apps(req.params.id)));
  api.patch('/devices/:id', (req, res) => { home.updateDevice(req.params.id, req.body); res.json({ ok: true }); });
  api.put('/plan', (req, res) => { home.savePlan(req.body); res.json({ ok: true }); });
  api.patch('/network', (req, res) => { home.setNetwork(req.body); res.json({ ok: true }); });
  api.post('/hue/pair', async (req, res) => res.json(await home.pairHue(req.body)));
  api.delete('/hue', async (req, res) => { await home.forgetHue(); res.json({ ok: true }); });
  api.get('/cameras/:id/stream', (req, res) => home.cameraStream(req.params.id, req, res));
  api.post('/cameras', async (req, res) => res.status(201).json(await home.addCamera(req.body)));
  api.delete('/cameras/:id', async (req, res) => { await home.removeCamera(req.params.id); res.json({ ok: true }); });
  api.post('/scenes', (req, res) => res.status(201).json(home.saveScene(req.body)));
  api.put('/scenes/:id', (req, res) => res.json(home.saveScene(req.body, req.params.id)));
  api.delete('/scenes/:id', (req, res) => { home.deleteScene(req.params.id); res.json({ ok: true }); });
  api.post('/scenes/:id/run', async (req, res) => res.json(await home.runScene(req.params.id)));
  const smartLife = home.drivers.tuya?.smartLife;
  if (smartLife) {
    api.post('/smart-life', async (req, res) => {
      const code = qrcode(0, 'M');
      code.addData(await smartLife.askLogin(req.body?.userCode));
      code.make();
      res.json({ image: code.createDataURL(6, 24) });
    });
    api.get('/smart-life', async (_req, res) => res.json({ linked: await smartLife.checkLogin() }));
    api.delete('/smart-life/:id', (req, res) => { smartLife.forget(req.params.id); home.changed(); res.json({ ok: true }); });
  }
  if (home.drivers.samsung) {
    api.get('/samsung/tvs', async (_req, res) => res.json(await home.drivers.samsung.find()));
    api.post('/samsung/tvs', async (req, res) => { await home.drivers.samsung.pair(req.body?.ip); await home.sync(); res.status(201).json({ ok: true }); });
    api.delete('/samsung/tvs/:id', async (req, res) => { home.drivers.samsung.forget(req.params.id); await home.sync(); res.json({ ok: true }); });
  }
  api.use((_req, _res, next) => next(new AppError('Endereço não encontrado.', 404)));
  app.use('/api', api);

  // Os arquivos em /assets têm hash no nome: o tablet pode guardá-los para sempre.
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(dist, { maxAge: 0 }));
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));

  app.use((error, _req, res, _next) => {
    const status = error.status || 500;
    if (status >= 500 && !(error instanceof AppError)) console.error(error);
    res.status(status).json({ error: error instanceof AppError ? error.message : status < 500 ? 'Pedido inválido.' : 'Algo deu errado no servidor.' });
  });
  return app;
}
