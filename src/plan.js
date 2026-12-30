const round = value => Math.round(value * 10) / 10;
const WALL_SNAP = 0.4;
const WALL_TYPES = ['tv', 'ac', 'switch'];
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

/** Solta o aparelho no cômodo embaixo do dedo; perto da borda, encosta na parede. */
export function movePlace({ rooms, places }, id, x, y) {
  const room = rooms.find(item => inside(item, x, y));
  if (!room) return { rooms, places };
  const dists = { n: y - room.y, s: room.y + room.h - y, w: x - room.x, e: room.x + room.w - x };
  const [wall, gap] = Object.entries(dists).sort((a, b) => a[1] - b[1])[0];
  const cx = value => clamp(round(value), round(room.x + 0.15), round(room.x + room.w - 0.15));
  const cy = value => clamp(round(value), round(room.y + 0.15), round(room.y + room.h - 0.15));
  const edge = {
    n: { x: cx(x), y: round(room.y + 0.12), wall: 'n' }, s: { x: cx(x), y: round(room.y + room.h - 0.12), wall: 's' },
    w: { x: round(room.x + 0.12), y: cy(y), wall: 'w' }, e: { x: round(room.x + room.w - 0.12), y: cy(y), wall: 'e' },
  };
  const pos = gap <= WALL_SNAP ? edge[wall] : { ...within(room, x, y), wall: null };
  return { rooms, places: places.map(place => (place.id === id ? { id, roomId: room.id, ...pos } : place)) };
}

/** Distribui os aparelhos do cômodo: de parede encostados atrás, o resto num grid centralizado. */
export function arrange({ rooms, places }, types = new Map()) {
  const next = places.map(place => ({ ...place }));
  for (const room of rooms) {
    const mine = next.filter(place => place.roomId === room.id);
    const onWall = mine.filter(place => WALL_TYPES.includes(types.get(place.id)));
    const grid = mine.filter(place => !WALL_TYPES.includes(types.get(place.id)));
    onWall.forEach((place, i) => {
      place.wall = 'n';
      place.x = round(room.x + (room.w * (i + 1)) / (onWall.length + 1));
      place.y = round(room.y + 0.12);
    });
    const n = grid.length;
    if (!n) continue;
    const cols = Math.max(1, Math.round(Math.sqrt((n * room.w) / room.h)));
    const rows = Math.ceil(n / cols);
    const mx = Math.min(0.35, room.w / (cols + 1));
    const top = round(room.y + (onWall.length ? 0.55 : Math.min(0.4, room.h / (rows + 1))));
    const bottom = round(room.y + room.h - Math.min(0.4, room.h / (rows + 1)));
    grid.forEach((place, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      place.wall = null;
      place.x = round(room.x + mx + (cols > 1 ? ((room.w - 2 * mx) * c) / (cols - 1) : (room.w - 2 * mx) / 2));
      place.y = rows > 1 ? round(top + ((bottom - top) * r) / (rows - 1)) : round((top + bottom) / 2);
    });
  }
  return { rooms, places: next };
}

export function assignPlace({ rooms, places }, id, roomId) {
  const room = rooms.find(item => item.id === roomId);
  const taken = places.filter(place => place.roomId === roomId && place.id !== id).length;
  const spot = room && within(room, room.x + room.w * (0.2 + 0.2 * (taken % 4)), room.y + room.h * (0.25 + 0.22 * (Math.floor(taken / 4) % 3)));
  return { rooms, places: places.map(place => (place.id === id ? { id, roomId: room ? roomId : null, x: spot?.x ?? null, y: spot?.y ?? null, wall: null } : place)) };
}
