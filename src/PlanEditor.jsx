import { useRef, useState } from 'react';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import { api } from './api.js';
import { DeviceIcon } from './device.jsx';
import { addRoom, arrange, assignPlace, changeRoom, movePlace, moveRoom, removeRoom } from './plan.js';
import { expand, toUnits } from './units.js';

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function Meters({ label, value, onChange }) {
  const [draft, setDraft] = useState(null);
  const commit = () => {
    const number = Number(String(draft).replace(',', '.'));
    if (draft !== null && number >= 0.5 && number <= 50) onChange(Math.round(number * 10) / 10);
    setDraft(null);
  };
  return <label>{label}<input inputMode="decimal" value={draft ?? String(value).replace('.', ',')} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => event.key === 'Enter' && commit()} /></label>;
}

export default function PlanEditor({ home, notify, saved }) {
  const units = toUnits(home.devices);
  const [plan, setPlan] = useState(() => ({ rooms: home.rooms, places: units.map(unit => ({ id: unit.id, roomId: unit.roomId, x: unit.x, y: unit.y, wall: unit.wall || null })) }));
  const types = new Map(units.map(unit => [unit.id, unit.type]));
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const svg = useRef(null);
  const drag = useRef(null);
  const devices = new Map(units.map(unit => [unit.id, unit]));
  const room = plan.rooms.find(item => item.id === selected);
  const perRoom = plan.places.reduce((map, place) => (place.roomId ? map.set(place.roomId, (map.get(place.roomId) || 0) + 1) : map), new Map());
  const radius = place => Math.max(0.13, Math.min(0.32, 0.32 * Math.sqrt(6 / (perRoom.get(place.roomId) || 1))));
  const [frame, setFrame] = useState(null); // congela o enquadramento durante o arraste
  const width = frame?.width ?? Math.max(8, ...plan.rooms.map(item => item.x + item.w + 1));
  const height = frame?.height ?? Math.max(6, ...plan.rooms.map(item => item.y + item.h + 1));

  const point = event => {
    const matrix = svg.current.getScreenCTM().inverse();
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
  };
  const start = (event, kind, item) => {
    event.stopPropagation();
    svg.current.setPointerCapture(event.pointerId);
    const { x, y } = point(event);
    drag.current = { kind, id: item.id, dx: x - item.x, dy: y - item.y };
    setFrame({ width, height });
    if (kind !== 'device') setSelected(item.id);
  };
  const move = event => {
    if (!drag.current) return;
    const { kind, id, dx, dy } = drag.current;
    const { x, y } = point(event);
    setPlan(current => {
      if (kind === 'device') return movePlace(current, id, x, y);
      if (kind === 'room') return moveRoom(current, id, x - dx, y - dy);
      const target = current.rooms.find(item => item.id === id);
      const size = value => Math.max(1, Math.min(50, Math.round(value * 10) / 10));
      return changeRoom(current, id, { w: size(x - target.x), h: size(y - target.y) });
    });
  };
  const end = () => { drag.current = null; setFrame(null); };
  const save = async () => {
    setSaving(true);
    try { await api('/plan', { method: 'PUT', body: { rooms: plan.rooms, places: expand(plan.places, units) } }); saved(); } catch (error) { notify(error.message); setSaving(false); }
  };
  const create = () => { const id = newId(); setPlan(current => addRoom(current, id, `Cômodo ${current.rooms.length + 1}`)); setSelected(id); };
  const tidy = () => setPlan(current => arrange(current, types));

  return (
    <div className="plan">
      <div className="plan-canvas">
        <svg ref={svg} viewBox={`-0.5 -0.5 ${width + 0.5} ${height + 0.5}`} onPointerMove={move} onPointerUp={end} onPointerCancel={end} role="img" aria-label="Planta da casa vista de cima">
          <defs><pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#24433c" strokeWidth="0.02" /></pattern></defs>
          <rect x="-0.5" y="-0.5" width={width + 1} height={height + 1} fill="url(#grid)" onPointerDown={() => setSelected(null)} />
          {plan.rooms.map(item => (
            <g key={item.id} className="plan-room" data-selected={item.id === selected}>
              <rect x={item.x} y={item.y} width={item.w} height={item.h} onPointerDown={event => start(event, 'room', item)} />
              <text x={item.x + 0.2} y={item.y + 0.45}>{item.name}</text>
              <text className="size" x={item.x + 0.2} y={item.y + item.h - 0.2}>{`${item.w} × ${item.h} m`.replaceAll('.', ',')}</text>
            </g>
          ))}
          {room && <circle className="handle" cx={room.x + room.w} cy={room.y + room.h} r="0.28" onPointerDown={event => start(event, 'resize', room)} />}
          {plan.places.filter(place => place.roomId).map(place => (
            <g key={place.id} className="plan-device" transform={`translate(${place.x} ${place.y})`} onPointerDown={event => start(event, 'device', place)}>
              <title>{devices.get(place.id)?.name}</title>
              <circle r={radius(place)} /><DeviceIcon type={devices.get(place.id)?.type} x={-radius(place) * 0.56} y={-radius(place) * 0.56} width={radius(place) * 1.12} height={radius(place) * 1.12} />
            </g>
          ))}
        </svg>
      </div>
      <aside className="plan-side">
        <div className="row"><button type="button" onClick={create}><Plus />Cômodo</button><button type="button" onClick={tidy} disabled={!plan.places.some(place => place.roomId)}><Wand2 />Arrumar</button><button type="button" className="primary" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar planta'}</button></div>
        {room ? (
          <section className="stack">
            <h2>{room.name || 'Cômodo'}</h2>
            <label>Nome<input value={room.name} maxLength="40" onChange={event => setPlan(changeRoom(plan, room.id, { name: event.target.value }))} /></label>
            <div className="row">
              <Meters key={`${room.id}w`} label="Largura (m)" value={room.w} onChange={w => setPlan(changeRoom(plan, room.id, { w }))} />
              <Meters key={`${room.id}h`} label="Comprimento (m)" value={room.h} onChange={h => setPlan(changeRoom(plan, room.id, { h }))} />
            </div>
            <button type="button" className="danger" onClick={() => { setPlan(removeRoom(plan, room.id)); setSelected(null); }}><Trash2 />Excluir cômodo</button>
          </section>
        ) : <p className="hint">{plan.rooms.length ? 'Toque em um cômodo para mudar nome e medidas. Arraste cômodos e aparelhos para posicionar.' : 'Comece criando um cômodo e informe as medidas em metros.'}</p>}
        <section className="stack">
          <h2>Onde fica cada aparelho</h2>
          {plan.places.length === 0 && <p className="hint">Os aparelhos aparecem aqui depois de conectar as contas em Ajustes.</p>}
          {plan.places.map(place => (
            <label key={place.id} className="assign"><span>{devices.get(place.id)?.name}</span>
              <select value={place.roomId || ''} onChange={event => setPlan(assignPlace(plan, place.id, event.target.value))}>
                <option value="">Sem lugar</option>
                {plan.rooms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ))}
        </section>
      </aside>
    </div>
  );
}
