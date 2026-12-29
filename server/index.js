import os from 'node:os';
import { createApp } from './app.js';
import { DemoDriver } from './drivers/demo.js';
import { SmartThingsDriver } from './drivers/smartthings.js';
import { TuyaCloud } from './drivers/tuya-cloud.js';
import { TuyaDriver } from './drivers/tuya.js';
import { Home } from './home.js';
import { Store } from './store.js';

const env = process.env;
const demo = env.NINHO_DEMO === '1';
const port = Number(env.PORT || 3001);
const store = new Store(env.NINHO_DATA || (demo ? 'data/demo' : 'data'));
const drivers = {};

if (demo) {
  drivers.demo = new DemoDriver();
  drivers.demo.seed(store.data);
} else {
  const cloud = env.TUYA_ACCESS_ID && env.TUYA_ACCESS_SECRET
    ? new TuyaCloud({ accessId: env.TUYA_ACCESS_ID, accessSecret: env.TUYA_ACCESS_SECRET, region: env.TUYA_REGION || 'us' })
    : null;
  drivers.tuya = new TuyaDriver({ cloud, store });
  drivers.smartthings = new SmartThingsDriver({
    store,
    clientId: env.SMARTTHINGS_CLIENT_ID,
    clientSecret: env.SMARTTHINGS_CLIENT_SECRET,
    redirectUri: env.SMARTTHINGS_REDIRECT_URI || 'https://httpbin.org/get',
    token: env.SMARTTHINGS_TOKEN,
  });
}

const home = new Home({ store, drivers });
home.start();
if (!store.data.devices.length) home.sync().catch(error => console.error(error.message));

const server = createApp({ store, home }).listen(port, error => {
  if (error) throw error;
  const addresses = Object.values(os.networkInterfaces()).flat().filter(item => item.family === 'IPv4' && !item.internal);
  console.log(`Ninho${demo ? ' (demonstração)' : ''} no ar:\n  http://localhost:${port}${addresses.map(item => `\n  http://${item.address}:${port}  <- abra este no tablet`).join('')}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    home.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
