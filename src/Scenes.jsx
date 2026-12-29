import { useState } from 'react';
import { Clock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api, post } from './api.js';

const DAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const DAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const when = ({ time, days }) => (time ? `${time} · ${days.length === 7 ? 'todo dia' : days.map(day => DAY_NAMES[day].slice(0, 3)).join(', ')}` : 'Só quando eu tocar');

function SceneForm({ scene, devices, close, notify }) {
  const [name, setName] = useState(scene.name || '');
  const [actions, setActions] = useState(() => new Map((scene.actions || []).map(action => [action.deviceId, action.controls])));
  const [time, setTime] = useState(scene.time || '');
  const [days, setDays] = useState(scene.time ? scene.days : [0, 1, 2, 3, 4, 5, 6]);
  const choose = (device, value) => {
    const next = new Map(actions);
    if (value === '') next.delete(device.id);
    else next.set(device.id, value === 'on' ? { power: true, ...(device.caps.includes('temperature') && { temperature: device.state.temperature ?? 23 }) } : { power: false });
    setActions(next);
  };
  const save = async event => {
    event.preventDefault();
    const body = { name, time: time || null, days, actions: [...actions].map(([deviceId, controls]) => ({ deviceId, controls })) };
    try { await api(scene.id ? `/scenes/${scene.id}` : '/scenes', { method: scene.id ? 'PUT' : 'POST', body }); close(); } catch (error) { notify(error.message); }
  };
  return (
    <form className="page stack" onSubmit={save}>
      <h1>{scene.id ? 'Editar cena' : 'Nova cena'}</h1>
      <label>Nome<input value={name} required maxLength="40" placeholder="Ex.: Boa noite" onChange={event => setName(event.target.value)} /></label>
      <fieldset><legend>O que acontece</legend>
        {devices.filter(device => device.caps.includes('power')).map(device => {
          const action = actions.get(device.id);
          return (
            <div key={device.id} className="scene-device"><span>{device.name}</span>
              {action?.temperature !== undefined && <input type="number" min="16" max="30" aria-label={`Temperatura de ${device.name}`} value={action.temperature} onChange={event => setActions(new Map(actions).set(device.id, { ...action, temperature: Number(event.target.value) }))} />}
              <select aria-label={device.name} value={action ? (action.power ? 'on' : 'off') : ''} onChange={event => choose(device, event.target.value)}><option value="">Não mexer</option><option value="on">Ligar</option><option value="off">Desligar</option></select>
            </div>
          );
        })}
      </fieldset>
      <label>Horário (opcional)<input type="time" value={time} onChange={event => setTime(event.target.value)} /></label>
      {time && <div className="segments days" role="group" aria-label="Dias da semana">{DAYS.map((label, day) => <button key={DAY_NAMES[day]} type="button" aria-label={DAY_NAMES[day]} aria-pressed={days.includes(day)} onClick={() => setDays(days.includes(day) ? days.filter(item => item !== day) : [...days, day].sort())}>{label}</button>)}</div>}
      <div className="row"><button type="submit" className="primary">Salvar cena</button><button type="button" onClick={close}>Cancelar</button></div>
    </form>
  );
}

export function Scenes({ home, notify, run }) {
  const [editing, setEditing] = useState(null);
  if (editing) return <SceneForm scene={editing} devices={home.devices.filter(device => !device.hidden)} notify={notify} close={() => setEditing(null)} />;
  const remove = async scene => {
    if (!window.confirm(`Excluir a cena "${scene.name}"?`)) return;
    try { await api(`/scenes/${scene.id}`, { method: 'DELETE' }); } catch (error) { notify(error.message); }
  };
  return (
    <div className="page stack">
      <header className="page-head"><h1>Cenas</h1><button type="button" className="primary" onClick={() => setEditing({})}><Plus />Nova cena</button></header>
      {home.scenes.length === 0 && <p className="hint">Uma cena muda vários aparelhos de uma vez, como apagar tudo na hora de dormir.</p>}
      {home.scenes.map(scene => (
        <article key={scene.id} className="scene">
          <button type="button" className="icon run" aria-label={`Executar ${scene.name}`} onClick={() => run(post(`/scenes/${scene.id}/run`), scene.name)}><Play /></button>
          <div><h2>{scene.name}</h2><small>{scene.time && <Clock />}{when(scene)} · {scene.actions.length} {scene.actions.length === 1 ? 'aparelho' : 'aparelhos'}</small></div>
          <button type="button" className="icon" aria-label={`Editar ${scene.name}`} onClick={() => setEditing(scene)}><Pencil /></button>
          <button type="button" className="icon" aria-label={`Excluir ${scene.name}`} onClick={() => remove(scene)}><Trash2 /></button>
        </article>
      ))}
    </div>
  );
}
