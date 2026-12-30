import assert from 'node:assert/strict';
import test from 'node:test';
import { expand, toUnits } from '../src/units.js';

const dev = (id, over = {}) => ({ id, provider: 'tuya', name: id, type: 'plug', caps: ['power'], roomId: 'esc', x: 1, y: 2, wall: null, hidden: false, state: { online: true, power: false }, ...over });

test('agrupa as saídas de um mesmo aparelho físico num item só', () => {
  const devices = [
    dev('tuya:A:switch_1', { externalId: 'A', name: 'Régua 1', state: { online: true, power: true } }),
    dev('tuya:A:switch_2', { externalId: 'A', name: 'Régua 2' }),
    dev('tuya:A:switch_3', { externalId: 'A', name: 'USB', type: 'usb' }),
    dev('tuya:B', { externalId: 'B', name: 'Luz', type: 'light' }),
  ];
  const units = toUnits(devices);
  assert.equal(units.length, 2);
  const regua = units.find(unit => unit.id === 'tuya:A');
  assert.equal(regua.outlets.length, 3);
  assert.equal(regua.multi, true);
  assert.equal(regua.name, 'Régua', 'nome base sem o número');
  assert.equal(regua.type, 'outlet', 'tipos misturados viram outlet');
  assert.equal(regua.summary, '1 de 3 ligadas');
  const luz = units.find(unit => unit.id === 'tuya:B');
  assert.equal(luz.multi, false);
  assert.equal(luz.type, 'light');
});

test('expand devolve a posição da unidade para cada saída', () => {
  const devices = [dev('tuya:A:switch_1', { externalId: 'A' }), dev('tuya:A:switch_2', { externalId: 'A' })];
  const units = toUnits(devices);
  const places = expand([{ id: 'tuya:A', roomId: 'sala', x: 3, y: 4, wall: 'n' }], units);
  assert.equal(places.length, 2);
  assert.ok(places.every(place => place.roomId === 'sala' && place.x === 3 && place.wall === 'n'));
  assert.deepEqual(places.map(place => place.id).sort(), ['tuya:A:switch_1', 'tuya:A:switch_2']);
});
