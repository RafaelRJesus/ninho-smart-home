import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Minus, Pencil, Plus, Power, Volume2, VolumeX, X } from 'lucide-react';
import { api } from './api.js';
import { TvRemote } from './TvRemote.jsx';
import { DeviceIcon, MODES, TYPES, describeState } from './device.jsx';

function Slider({ label, value = 0, suffix = '%', disabled, onCommit }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return (
    <label className="slider">
      <span>{label}<b>{draft}{suffix}</b></span>
      <input type="range" min="0" max="100" value={draft} disabled={disabled} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} />
    </label>
  );
}

// Seletor de cor por matiz (0–360) com uma faixa de arco-íris.
function ColorSlider({ value = 0, disabled, onCommit }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => onCommit(draft);
  return (
    <label className="slider color">
      <span>Cor<b style={{ color: `hsl(${draft} 85% 55%)` }}>●</b></span>
      <input type="range" min="0" max="360" value={draft} disabled={disabled} style={{ background: 'linear-gradient(to right,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)' }} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} />
    </label>
  );
}

function Temperature({ value = 23, ambient, disabled, onCommit }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef(null);
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Espera a pessoa parar de tocar para mandar um comando só.
  const change = step => {
    const next = Math.max(16, Math.min(30, Math.round(draft) + step));
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onCommit(next), 600);
  };
  return (
    <div className="temperature">
      <button type="button" aria-label="Diminuir temperatura" disabled={disabled || draft <= 16} onClick={() => change(-1)}><Minus /></button>
      <div><output>{draft}°</output>{ambient !== undefined && <small>Ambiente: {ambient}°</small>}</div>
      <button type="button" aria-label="Aumentar temperatura" disabled={disabled || draft >= 30} onClick={() => change(1)}><Plus /></button>
    </div>
  );
}

function Edit({ device, done, notify }) {
  const [name, setName] = useState(device.name);
  const [type, setType] = useState(device.type);
  const [hidden, setHidden] = useState(device.hidden);
  const save = async event => {
    event.preventDefault();
    try { await api(`/devices/${encodeURIComponent(device.id)}`, { method: 'PATCH', body: { name, type, hidden } }); done(); } catch (error) { notify(error.message); }
  };
  return (
    <form className="stack" onSubmit={save}>
      <label>Nome<input value={name} maxLength="40" required onChange={event => setName(event.target.value)} /></label>
      <label>Tipo<select value={type} onChange={event => setType(event.target.value)}>{Object.entries(TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={hidden} onChange={event => setHidden(event.target.checked)} />Esconder do mapa e da lista</label>
      <div className="row"><button type="submit" className="primary">Salvar</button><button type="button" onClick={done}>Cancelar</button></div>
    </form>
  );
}

export function DevicePanel({ device, command, close, notify, back }) {
  const [editing, setEditing] = useState(false);
  const { caps, state } = device;
  const send = controls => command(device, controls);
  const disabled = !state.online;
  const source = { local: 'Direto pela rede de casa', nuvem: 'Pela internet', demo: 'Demonstração' }[state.via];
  return (
    <section className="device-panel" aria-label={device.name}>
      <header>
        {back && <button type="button" className="icon" aria-label="Voltar" onClick={back}><ChevronLeft /></button>}
        <DeviceIcon type={device.type} />
        <div><h2>{device.name}</h2><small>{[device.room, describeState(device)].filter(Boolean).join(' · ')}</small></div>
        <button type="button" className="icon" aria-label="Editar aparelho" onClick={() => setEditing(!editing)}><Pencil /></button>
        <button type="button" className="icon" aria-label="Fechar" onClick={close}><X /></button>
      </header>
      {editing ? <Edit device={device} notify={notify} done={() => setEditing(false)} /> : <>
        {device.provider === 'camera' && <div className="camera-view"><img alt={device.name} src={`/api/cameras/${encodeURIComponent(device.externalId)}/stream?reload=${Date.now()}`} /></div>}
        {caps.includes('power') && <button type="button" className="power" data-on={Boolean(state.power)} disabled={disabled || device.busy} onClick={() => send({ power: !state.power })}><Power />{state.power ? 'Desligar' : 'Ligar'}</button>}
        {caps.includes('temperature') && <Temperature value={state.temperature} ambient={state.ambient} disabled={disabled} onCommit={temperature => send({ temperature })} />}
        {caps.includes('mode') && state.modes?.length > 0 && <div className="segments" role="group" aria-label="Modo">{state.modes.map(mode => <button type="button" key={mode} aria-pressed={state.mode === mode} disabled={disabled} onClick={() => send({ mode })}>{MODES[mode] || mode}</button>)}</div>}
        {caps.includes('brightness') && <Slider label="Brilho" value={state.brightness} disabled={disabled} onCommit={brightness => send({ brightness })} />}
        {caps.includes('warmth') && <Slider label="Tom da luz (quente → fria)" suffix="" value={state.warmth} disabled={disabled} onCommit={warmth => send({ warmth })} />}
        {caps.includes('color') && <ColorSlider value={state.color} disabled={disabled} onCommit={color => send({ color })} />}
        {caps.includes('volume') && <Slider label="Volume" value={state.volume} disabled={disabled} onCommit={volume => send({ volume })} />}
        {caps.includes('mute') && <button type="button" disabled={disabled} onClick={() => send({ mute: !state.mute })}>{state.mute ? <Volume2 /> : <VolumeX />}{state.mute ? 'Ativar som' : 'Tirar o som'}</button>}
        {device.provider === 'samsung' && state.power && <TvRemote device={device} notify={notify} />}
        {state.watts !== undefined && <p className="source">Consumo agora: <b>{state.watts} W</b></p>}
        {source && <small className="source">{source}</small>}
      </>}
    </section>
  );
}
