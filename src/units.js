/** Agrupa as saídas de um mesmo aparelho físico (ex.: uma régua de 4 tomadas) num só item. */
const stripNumber = name => name.replace(/\s*\d+$/, '').trim();

export function groupKey(device) {
  return device.provider === 'tuya' && device.externalId ? `tuya:${device.externalId}` : device.id;
}

function baseName(outlets) {
  const bases = outlets.map(outlet => stripNumber(outlet.name));
  return bases.every(base => base && base === bases[0]) ? bases[0] : (stripNumber(outlets[0].name) || outlets[0].name);
}

/** Lista de aparelhos -> lista de "unidades" físicas, cada uma com suas saídas. */
export function toUnits(devices) {
  const map = new Map();
  for (const device of devices) {
    const key = groupKey(device);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(device);
  }
  return [...map.entries()].map(([id, outlets]) => {
    const rep = outlets.find(outlet => outlet.roomId) || outlets[0];
    const multi = outlets.length > 1;
    const types = new Set(outlets.map(outlet => outlet.type));
    const on = outlets.filter(outlet => outlet.state.online && outlet.state.power).length;
    const online = outlets.some(outlet => outlet.state.online);
    return {
      id, outlets, multi, count: outlets.length,
      name: multi ? baseName(outlets) : rep.name,
      type: multi ? (types.size === 1 ? [...types][0] : 'outlet') : rep.type,
      caps: rep.caps, provider: rep.provider,
      roomId: rep.roomId, x: rep.x, y: rep.y, wall: rep.wall || null,
      hidden: outlets.every(outlet => outlet.hidden),
      busy: outlets.some(outlet => outlet.busy),
      summary: multi ? (on ? `${on} de ${outlets.length} ligadas` : 'Todas desligadas') : null,
      state: { online, power: on > 0, via: rep.state.via },
    };
  });
}

/** Posições por unidade -> posições por saída (cada saída herda o lugar da sua unidade). */
export function expand(unitPlaces, units) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  return unitPlaces.flatMap(place => {
    const unit = byId.get(place.id);
    if (!unit) return [{ id: place.id, roomId: place.roomId, x: place.x, y: place.y, wall: place.wall || null }];
    return unit.outlets.map(outlet => ({ id: outlet.id, roomId: place.roomId, x: place.x, y: place.y, wall: place.wall || null }));
  });
}
