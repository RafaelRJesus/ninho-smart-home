import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { House, PenLine, Play, Power, Send, Settings as SettingsIcon, Workflow, X } from 'lucide-react';
import { api, post } from './api.js';
import { DeviceIcon, describeState } from './device.jsx';
import { DevicePanel } from './DevicePanel.jsx';
import { toUnits } from './units.js';
import { Scenes } from './Scenes.jsx';
import { Settings } from './Settings.jsx';
import './styles.css';

try {
  const root = document.documentElement;
  const theme = localStorage.getItem('ninho-theme');
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  if (localStorage.getItem('ninho-panel') === 'on') root.dataset.panel = 'on';
} catch { /* localStorage indisponível */ }

const House3D = lazy(() => import('./House3D.jsx'));
const PlanEditor = lazy(() => import('./PlanEditor.jsx'));
const VIEWS = [['home', 'Casa', House], ['scenes', 'Cenas', Workflow], ['plan', 'Planta', PenLine], ['settings', 'Ajustes', SettingsIcon]];

function PinGate({ configured, done }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    try { await post(configured ? '/login' : '/setup', { pin }); done(); } catch (failure) { setError(failure.message); setPin(''); }
  };
  return (
    <main className="gate"><form className="stack" onSubmit={submit}>
      <img src="/icon.svg" alt="" width="64" height="64" />
      <h1>{configured ? 'PIN da casa' : 'Crie o PIN da casa'}</h1>
      <p className="hint">{configured ? 'Este aparelho fica liberado por 180 dias.' : 'De 6 a 12 números. Todos da casa usam o mesmo.'}</p>
      <input aria-label="PIN" type="password" inputMode="numeric" autoComplete={configured ? 'current-password' : 'new-password'} autoFocus required value={pin} onChange={event => setPin(event.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="primary">{configured ? 'Entrar' : 'Criar PIN'}</button>
    </form></main>
  );
}

function DeviceRow({ device, open, toggle }) {
  const { state, caps } = device;
  return (
    <li className="device" data-on={Boolean(state.online && state.power)} data-offline={!state.online}>
      <button type="button" className="device-name" onClick={() => open(device)}><DeviceIcon type={device.type} /><span><b>{device.name}</b><small>{device.summary || describeState(device)}</small></span></button>
      {caps.includes('power') && <button type="button" role="switch" className="switch" aria-checked={Boolean(state.power)} aria-label={device.name} disabled={!state.online || device.busy} onClick={() => toggle(device)}><i /></button>}
    </li>
  );
}

function UnitPanel({ unit, open, toggle, toggleAll, close }) {
  return (
    <section className="device-panel" aria-label={unit.name}>
      <header>
        <DeviceIcon type={unit.type} />
        <div><h2>{unit.name}</h2><small>{unit.summary}</small></div>
        <button type="button" className="icon" aria-label="Fechar" onClick={close}><X /></button>
      </header>
      <button type="button" className="power" data-on={Boolean(unit.state.power)} disabled={!unit.state.online} onClick={() => toggleAll(unit)}><Power />{unit.state.power ? 'Desligar tudo' : 'Ligar tudo'}</button>
      <ul className="outlets">{unit.outlets.map(outlet => <DeviceRow key={outlet.id} device={outlet} open={open} toggle={toggle} />)}</ul>
    </section>
  );
}

function CommandBar({ run }) {
  const [text, setText] = useState('');
  const submit = event => { event.preventDefault(); if (text.trim()) { run(post('/say', { text })); setText(''); } };
  return <form className="command" onSubmit={submit}><input aria-label="Comando" value={text} maxLength="200" placeholder="Apagar as luzes da sala" onChange={event => setText(event.target.value)} /><button type="submit" className="icon" aria-label="Enviar comando"><Send /></button></form>;
}

function App({ expired }) {
  const [home, setHome] = useState(null);
  const [live, setLive] = useState(true);
  const [view, setView] = useState('home');
  const [selectedId, setSelectedId] = useState(null);
  const [pending, setPending] = useState({}); // comandos ainda sem resposta: { idDoAparelho: controles }
  const [message, setMessage] = useState('');
  const timer = useRef(null);
  const notify = useCallback(text => { setMessage(text); clearTimeout(timer.current); timer.current = setTimeout(() => setMessage(''), 5000); }, []);
  const load = useCallback(() => api('/home').then(setHome).catch(error => (error.status === 401 ? expired() : notify(error.message))), [expired, notify]);

  useEffect(() => {
    const setTime = () => { const hour = new Date().getHours(); document.documentElement.dataset.time = hour < 6 ? 'night' : hour < 10 ? 'dawn' : hour < 18 ? 'day' : hour < 21 ? 'dusk' : 'night'; };
    setTime();
    const clock = setInterval(setTime, 600000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    load();
    const source = new EventSource('/api/events');
    source.onopen = () => { setLive(true); load(); };
    source.onerror = () => {
      setLive(false);
      if (source.readyState === EventSource.CLOSED) load();
    };
    source.onmessage = ({ data }) => {
      const event = JSON.parse(data);
      if (event.type === 'home') load();
      else setHome(current => current && { ...current, devices: current.devices.map(device => (device.id === event.id ? { ...device, state: event.state } : device)) });
    };
    return () => source.close();
  }, [load]);

  const devices = useMemo(() => (home?.devices || []).map(device => (pending[device.id] ? { ...device, busy: true, state: { ...device.state, ...pending[device.id] } } : device)), [home, pending]);
  if (!home) return <main className="gate"><p className="hint">{message || 'Abrindo a casa…'}</p></main>;

  const command = async (device, controls) => {
    setPending(current => ({ ...current, [device.id]: controls }));
    try {
      const state = await post(`/devices/${encodeURIComponent(device.id)}/command`, controls);
      setHome(current => ({ ...current, devices: current.devices.map(item => (item.id === device.id ? { ...item, state } : item)) }));
    } catch (error) { notify(error.message); }
    setPending(({ [device.id]: _done, ...rest }) => rest);
  };
  const toggle = device => command(device, { power: !device.state.power });
  const toggleUnit = unit => (unit.multi ? Promise.all(unit.outlets.map(outlet => command(outlet, { power: !unit.state.power }))) : toggle(unit.outlets[0]));
  // Troca de tela com transição suave quando o navegador suporta (e sem animação para quem prefere menos movimento).
  const go = useCallback(view => {
    const smooth = typeof document !== 'undefined' && document.startViewTransition && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (smooth) document.startViewTransition(() => flushSync(() => setView(view)));
    else setView(view);
  }, []);
  const open = item => { setSelectedId(item.id); go('home'); };
  const run = (promise, name) => promise.then(result => notify(result.reply || (result.failed.length ? `Sem resposta de: ${result.failed.join(', ')}.` : `Cena "${name}" executada.`))).catch(error => notify(error.message));
  const tap = unit => {
    if (unit.busy) return;
    if (unit.multi) open(unit);
    else if (['light', 'plug', 'usb', 'usbc', 'switch'].includes(unit.type) && unit.state.online && unit.caps.includes('power')) toggle(unit.outlets[0]);
    else open(unit);
  };

  const visible = devices.filter(device => !device.hidden);
  const units = toUnits(visible);
  const unitOf = device => units.find(unit => unit.outlets.some(outlet => outlet.id === device.id));
  const selectedUnit = units.find(unit => unit.id === selectedId && unit.multi);
  const selectedDevice = !selectedUnit && devices.find(device => device.id === selectedId);
  const groups = [...home.rooms.map(room => [room.name, units.filter(unit => unit.roomId === room.id)]), [home.rooms.length ? 'Sem lugar na planta' : 'Aparelhos', units.filter(unit => !unit.roomId)]].filter(([, items]) => items.length);
  const lightsOn = visible.filter(device => device.type === 'light' && device.state.online && device.state.power).length;
  const poweredOn = visible.filter(device => device.type !== 'light' && device.caps.includes('power') && device.state.online && device.state.power).length;
  const online = visible.filter(device => device.state.online).length;
  const watts = visible.reduce((sum, device) => sum + (device.state.watts || 0), 0);
  const summary = `${lightsOn} ${lightsOn === 1 ? 'luz acesa' : 'luzes acesas'} · ${poweredOn} ${poweredOn === 1 ? 'ligado' : 'ligados'} · ${online}/${visible.length} conectados${watts ? ` · ${watts} W` : ''}`;

  return (
    <div className="app">
      <nav aria-label="Principal">{VIEWS.map(([id, label, Icon]) => <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => go(id)}><Icon aria-hidden="true" /><span>{label}</span></button>)}</nav>
      <main className="view">
        {!live && <p className="offline" role="status">Reconectando ao servidor…</p>}
        <Suspense fallback={<p className="notice hint">Carregando…</p>}>
          {view === 'home' && <div className="home">
            {home.rooms.length ? <House3D rooms={home.rooms} devices={units} selectedId={selectedId} onTap={tap} />
              : <div className="notice"><h1>Monte a planta da casa</h1><p className="hint">Desenhe os cômodos com as medidas em metros para o mapa 3D aparecer aqui.</p><button type="button" className="primary" onClick={() => go('plan')}>Desenhar planta</button></div>}
            <aside className="side">
              {visible.length > 0 && <p className="summary" role="status">{summary}</p>}
              {selectedUnit && <UnitPanel key={selectedUnit.id} unit={selectedUnit} open={open} toggle={toggle} toggleAll={toggleUnit} close={() => setSelectedId(null)} />}
              {selectedDevice && <DevicePanel key={selectedDevice.id} device={selectedDevice} command={command} notify={notify} close={() => setSelectedId(null)} back={unitOf(selectedDevice)?.multi ? () => setSelectedId(unitOf(selectedDevice).id) : undefined} />}
              <CommandBar run={run} />
              {home.scenes.length > 0 && <div className="chips">{home.scenes.map(scene => <button type="button" key={scene.id} onClick={() => run(post(`/scenes/${scene.id}/run`), scene.name)}><Play />{scene.name}</button>)}</div>}
              {groups.map(([name, items]) => <section key={name}><h2>{name}</h2><ul>{items.map(unit => <DeviceRow key={unit.id} device={unit} open={open} toggle={toggleUnit} />)}</ul></section>)}
              {!visible.length && <div className="stack"><p className="hint">Nenhum aparelho ainda. Conecte a Tuya e a TV Samsung.</p><button type="button" onClick={() => go('settings')}>Abrir Ajustes</button></div>}
            </aside>
          </div>}
          {view === 'scenes' && <Scenes home={{ ...home, devices }} notify={notify} run={run} />}
          {view === 'plan' && <PlanEditor home={home} notify={notify} saved={() => { notify('Planta salva.'); go('home'); load(); }} />}
          {view === 'settings' && <Settings home={home} notify={notify} open={open} logout={() => post('/logout').finally(expired)} />}
        </Suspense>
      </main>
      <div className="toast" role="status" data-show={Boolean(message)}>{message}</div>
    </div>
  );
}

function Root() {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const check = useCallback(() => api('/session').then(setSession).catch(failure => setError(failure.message)), []);
  useEffect(() => { check(); }, [check]);
  if (!session) return <main className="gate"><div className="stack"><p className="hint">{error || 'Abrindo a casa…'}</p>{error && <button type="button" onClick={() => { setError(''); check(); }}>Tentar de novo</button>}</div></main>;
  return session.open ? <App expired={check} /> : <PinGate configured={session.configured} done={check} />;
}

createRoot(document.getElementById('root')).render(<Root />);
