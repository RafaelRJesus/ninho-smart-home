import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';

export const newStore = () => new Store(mkdtempSync(path.join(os.tmpdir(), 'ninho-')));
export const until = async (check, ms = 4000) => {
  const limit = Date.now() + ms;
  while (!check()) {
    if (Date.now() > limit) throw new Error('A condição não aconteceu a tempo.');
    await new Promise(resolve => { setTimeout(resolve, 15); });
  }
};
