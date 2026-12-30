import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, House, Minus, Pause, Play, Plus } from 'lucide-react';
import { api, post } from './api.js';

const PAD = [
  ['back', 'Voltar', ArrowLeft], ['up', 'Para cima', ChevronUp], ['home', 'Início', House],
  ['left', 'Para a esquerda', ChevronLeft], ['ok', 'OK'], ['right', 'Para a direita', ChevronRight],
  ['play', 'Reproduzir', Play], ['down', 'Para baixo', ChevronDown], ['pause', 'Pausar', Pause],
];

export function TvRemote({ device, notify }) {
  const path = `/devices/${encodeURIComponent(device.id)}`;
  const [apps, setApps] = useState(null);
  const [channel, setChannel] = useState('');
  useEffect(() => {
    let current = true;
    api(`${path}/apps`).then(list => current && setApps(list)).catch(() => current && setApps([]));
    return () => { current = false; };
  }, [path]);
  const send = (body, done) => post(`${path}/remote`, body).then(() => done && notify(done)).catch(error => notify(error.message));
  const go = event => { event.preventDefault(); send({ channel }); setChannel(''); };
  return (
    <div className="remote stack">
      <h3>Aplicativos</h3>
      {apps === null && <p className="hint">Vendo o que está instalado…</p>}
      {apps?.length === 0 && <p className="hint">A TV não informou os aplicativos. Use Início e as setas.</p>}
      {apps?.length > 0 && <div className="chips">{apps.map(app => <button type="button" key={app.id} onClick={() => send({ app: app.id }, `Abrindo ${app.name}…`)}>{app.name}</button>)}</div>}
      <h3>Canal</h3>
      <div className="channel">
        <button type="button" aria-label="Canal anterior" onClick={() => send({ key: 'channelDown' })}><Minus /></button>
        <form onSubmit={go}><input aria-label="Número do canal" inputMode="numeric" pattern="[0-9]{1,4}" maxLength="4" required placeholder="Número" value={channel} onChange={event => setChannel(event.target.value.replace(/\D/g, ''))} /><button type="submit">Ir</button></form>
        <button type="button" aria-label="Próximo canal" onClick={() => send({ key: 'channelUp' })}><Plus /></button>
      </div>
      <h3>Navegar</h3>
      <div className="pad">
        {PAD.map(([key, label, Icon]) => <button type="button" key={key} aria-label={label} onClick={() => send({ key })}>{Icon ? <Icon /> : label}</button>)}
      </div>
      <div className="row"><button type="button" onClick={() => send({ key: 'guide' })}>Guia</button><button type="button" onClick={() => send({ key: 'source' })}>Entradas</button></div>
    </div>
  );
}
