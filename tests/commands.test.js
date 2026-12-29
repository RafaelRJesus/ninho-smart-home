import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCommand } from '../server/commands.js';

const devices = [
  { id: 1, name: 'Luz da sala', type: 'light', room: 'Sala', caps: ['power', 'brightness'] },
  { id: 2, name: 'Abajur', type: 'light', room: 'Sala', caps: ['power'] },
  { id: 3, name: 'Ar da sala', type: 'ac', room: 'Sala', caps: ['power', 'temperature'] },
  { id: 4, name: 'Ar do quarto', type: 'ac', room: 'Quarto', caps: ['power', 'temperature'] },
  { id: 5, name: 'TV', type: 'tv', room: 'Sala', caps: ['power', 'volume'] },
];
const cases = [
  ['Apague as luzes da sala', [1, 2], { power: false }],
  ['desligar tudo', [1, 2, 3, 4, 5], { power: false }],
  ['Ligar abajur', [2], { power: true }],
  ['Ar do quarto em 22 graus', [4], { temperature: 22 }],
  ['ligar ar do quarto em 20', [4], { power: true, temperature: 20 }],
  ['luz da sala com brilho em 40', [1], { brightness: 40 }],
  ['volume da tv em 20', [5], { volume: 20 }],
  ['acender a luz do quarto', [], { power: true }],
  ['que horas são', [], {}],
];
for (const [phrase, ids, controls] of cases) {
  test(`entende "${phrase}"`, () => {
    const result = parseCommand(phrase, devices);
    assert.deepEqual(result.targets.map(device => device.id), ids);
    assert.deepEqual(result.controls, controls);
  });
}
