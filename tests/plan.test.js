import assert from 'node:assert/strict';
import test from 'node:test';
import { addRoom, arrange, assignPlace, changeRoom, movePlace, moveRoom, removeRoom } from '../src/plan.js';

const plan = () => ({
  rooms: [{ id: 'a', name: 'Sala', x: 0, y: 0, w: 4, h: 4 }, { id: 'b', name: 'Quarto', x: 6, y: 0, w: 3, h: 3 }],
  places: [{ id: 'luz', roomId: 'b', x: 7, y: 1 }],
});

test('cômodo encosta no vizinho e leva os aparelhos junto', () => {
  const moved = moveRoom(plan(), 'b', 4.15, 0.1);
  assert.deepEqual([moved.rooms[1].x, moved.rooms[1].y], [4, 0]);
  assert.equal(moved.places[0].x, 5);
});
test('aparelho troca de cômodo ao ser arrastado e ignora área fora da casa', () => {
  assert.equal(movePlace(plan(), 'luz', 1, 1).places[0].roomId, 'a');
  assert.equal(movePlace(plan(), 'luz', 5, 5).places[0].roomId, 'b');
});
test('diminuir, excluir e criar cômodos mantém a planta coerente', () => {
  assert.equal(changeRoom(assignPlace(plan(), 'luz', 'a'), 'a', { w: 1 }).places[0].x <= 0.8, true);
  assert.equal(removeRoom(plan(), 'b').places[0].roomId, null);
  assert.equal(addRoom(plan(), 'c', 'Banheiro').rooms[2].x, 9);
});

test('arrumar põe os de parede atrás e o resto num grid sem empilhar', () => {
  const base = { rooms: [{ id: 'a', name: 'Sala', x: 0, y: 0, w: 4, h: 4 }], places: Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, roomId: 'a', x: 2, y: 2, wall: null })) };
  const types = new Map(base.places.map((p, i) => [p.id, i === 0 ? 'tv' : i === 1 ? 'ac' : 'plug']));
  const { places } = arrange(base, types);
  const tv = places.find(p => p.id === 'd0');
  assert.equal(tv.wall, 'n');
  assert.ok(tv.y <= 0.3, 'parede de trás');
  const grid = places.filter(p => !['d0', 'd1'].includes(p.id));
  const spots = new Set(grid.map(p => `${p.x},${p.y}`));
  assert.equal(spots.size, grid.length, 'sem posições repetidas');
  assert.ok(grid.every(p => p.x >= 0 && p.x <= 4 && p.y >= 0 && p.y <= 4), 'dentro do cômodo');
});
test('arrastar para a borda encosta na parede e para o meio solta no chão', () => {
  const base = { rooms: [{ id: 'a', name: 'Sala', x: 0, y: 0, w: 4, h: 4 }], places: [{ id: 'tv', roomId: 'a', x: 2, y: 2, wall: null }] };
  assert.equal(movePlace(base, 'tv', 2, 0.1).places[0].wall, 'n');
  assert.equal(movePlace(base, 'tv', 3.95, 2).places[0].wall, 'e');
  assert.equal(movePlace(base, 'tv', 2, 2).places[0].wall, null);
});
