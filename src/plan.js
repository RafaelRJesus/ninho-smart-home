const round = value => Math.round(value * 10) / 10;
const inside = (room, x, y) => x >= room.x && x <= room.x + room.w && y >= room.y && y <= room.y + room.h;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const within = (room, x, y) => ({ x: clamp(round(x), round(room.x + 0.2), round(room.x + room.w - 0.2)), y: clamp(round(y), round(room.y + 0.2), round(room.y + room.h - 0.2)) });

/** Encosta a borda no vizinho mais próximo, para não sobrar fresta entre os cômodos. */
function snap(value, size, edges) {
  let best = { gap: 0.25, value };
  for (const edge of edges) {
    for (const candidate of [edge, edge - size]) {
      const gap = Math.abs(candidate - value);
      if (gap < best.gap && candidate >= 0) best = { gap, value: candidate };
    }
  }
  return best.value;
}

export function moveRoom({ rooms, places }, id, x, y) {
  const room = rooms.find(item => item.id === id);
  const others = rooms.filter(item => item.id !== id);
  const next = {
    x: round(clamp(snap(x, room.w, others.flatMap(item => [item.x, item.x + item.w])), 0, 100)),
    y: round(clamp(snap(y, room.h, others.flatMap(item => [item.y, item.y + item.h])), 0, 100)),
  };
  return {
    rooms: rooms.map(item => (item.id === id ? { ...item, ...next } : item)),
    places: places.map(place => (place.roomId === id ? { ...place, x: round(place.x + next.x - room.x), y: round(place.y + next.y - room.y) } : place)),
  };
}

export function changeRoom({ rooms, places }, id, patch) {
  const next = { ...rooms.find(item => item.id === id), ...patch };
  return {
    rooms: rooms.map(item => (item.id === id ? next : item)),
    places: places.map(place => (place.roomId === id ? { ...place, ...within(next, place.x, place.y) } : place)),
  };
}

export function removeRoom({ rooms, places }, id) {
  return { rooms: rooms.filter(room => room.id !== id), places: places.map(place => (place.roomId === id ? { id: place.id, roomId: null, x: null, y: null } : place)) };
}

export function addRoom({ rooms, places }, id, name) {
  const x = rooms.length ? round(Math.max(...rooms.map(room => room.x + room.w))) : 0;
  return { rooms: [...rooms, { id, name, x, y: 0, w: 3, h: 3 }], places };
}

/** Solta o aparelho no cômodo que estiver embaixo do dedo; fora da casa, ele fica onde estava. */
export function movePlace({ rooms, places }, id, x, y) {
  const room = rooms.find(item => inside(item, x, y));
  if (!room) return { rooms, places };
  return { rooms, places: places.map(place => (place.id === id ? { id, roomId: room.id, ...within(room, x, y) } : place)) };
}

export function assignPlace({ rooms, places }, id, roomId) {
  const room = rooms.find(item => item.id === roomId);
  const taken = places.filter(place => place.roomId === roomId && place.id !== id).length;
  const spot = room && within(room, room.x + room.w * (0.25 + 0.25 * (taken % 3)), room.y + room.h * (0.3 + 0.3 * (Math.floor(taken / 3) % 2)));
  return { rooms, places: places.map(place => (place.id === id ? { id, roomId: room ? roomId : null, x: spot?.x ?? null, y: spot?.y ?? null } : place)) };
}
