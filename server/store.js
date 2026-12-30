import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const empty = () => ({ auth: null, rooms: [], devices: [], scenes: [], tuya: {}, samsung: {}, smartLife: [], cameras: [], hue: { ip: null, key: null }, localOnly: false });

/** Guarda a casa inteira em um único JSON. Para uma residência, isso é mais rápido e simples que um banco. */
export class Store {
  constructor(directory) {
    this.file = path.join(directory, 'ninho.json');
    mkdirSync(directory, { recursive: true });
    this.data = existsSync(this.file) ? { ...empty(), ...JSON.parse(readFileSync(this.file, 'utf8')) } : empty();
  }

  /** Grava em arquivo temporário e renomeia: uma queda de energia não corrompe os dados. */
  save() {
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
    chmodSync(this.file, 0o600);
  }
}
