import assert from 'node:assert/strict';
import test from 'node:test';
import { addRoom, assignPlace, changeRoom, movePlace, moveRoom, removeRoom } from '../src/plan.js';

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
