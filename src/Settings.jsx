import { useState } from 'react';
import { LogOut, Maximize, RefreshCw } from 'lucide-react';
import { api, post } from './api.js';

function Status({ ok, children }) { return <p className="status" data-ok={ok}>{children}</p>; }

function SamsungTv({ status, notify }) {
  const [found, setFound] = useState(null);
  const [ip, setIp] = useState('');
  const [busy, setBusy] = useState('');
  const act = async (label, work) => {
    setBusy(label);
    try { await work(); } catch (error) { notify(error.message); }
    setBusy('');
  };
  const search = () => act('search', async () => setFound(await api('/samsung/tvs')));
  const connect = address => act('pair', async () => { await post('/samsung/tvs', { ip: address }); setFound(null); setIp(''); notify('TV conectada.'); });
  const forget = tv => window.confirm(`Desconectar ${tv.name}?`) && act('forget', () => api(`/samsung/tvs/${encodeURIComponent(tv.id)}`, { method: 'DELETE' }));
  const available = found?.filter(tv => !tv.paired);
  return (
    <section className="card stack">
      <h2>TV Samsung</h2>
      {status.tvs.map(tv => <div key={tv.id} className="tv"><span><Status ok>{tv.name}</Status><small>{tv.model}</small></span><button type="button" disabled={Boolean(busy)} onClick={() => forget(tv)}>Desconectar</button></div>)}
      {!found && !busy && <p className="hint">Deixe a TV ligada e na mesma rede do Ninho.</p>}
      {available?.map(tv => <div key={tv.ip} className="tv"><span>{tv.name}<small>{tv.model} · {tv.ip}</small></span><button type="button" className="primary" disabled={Boolean(busy)} onClick={() => connect(tv.ip)}>Conectar</button></div>)}
      {available?.length === 0 && <form className="stack" onSubmit={event => { event.preventDefault(); connect(ip); }}>
        <label>Nenhuma TV nova apareceu. Digite o IP dela, que está nos ajustes de rede da TV<input value={ip} required inputMode="decimal" placeholder="192.168.0.20" onChange={event => setIp(event.target.value)} /></label>
        <button type="submit" disabled={Boolean(busy)}>Conectar por IP</button>
      </form>}
      {busy === 'pair' && <p className="status" role="status">Olhe para a TV e escolha Permitir com o controle remoto.</p>}
      <button type="button" disabled={Boolean(busy)} onClick={search}>{busy === 'search' ? 'Procurando…' : 'Procurar TV'}</button>
    </section>
  );
}

export function Settings({ home, notify, open, logout }) {
  const [busy, setBusy] = useState(false);
  const { tuya, samsung, demo } = home.integrations;
  const hidden = home.devices.filter(device => device.hidden);
  const synced = ({ total, errors }) => notify(errors.length ? errors.join(' ') : `${total} ${total === 1 ? 'aparelho encontrado' : 'aparelhos encontrados'}.`);
  const sync = async () => {
    setBusy(true);
    try { synced(await post('/sync')); } catch (error) { notify(error.message); }
    setBusy(false);
  };
  return (
    <div className="page stack">
      <header className="page-head"><h1>Ajustes</h1><button type="button" className="primary" disabled={busy} onClick={sync}><RefreshCw />{busy ? 'Procurando…' : 'Procurar aparelhos'}</button></header>
      {demo && <section className="card"><h2>Demonstração</h2><Status ok>Aparelhos de mentira. Para usar a casa real, rode npm start.</Status></section>}
      {tuya && <section className="card stack"><h2>Tuya / Ekaza</h2>
        {tuya.configured ? <Status ok={!tuya.error}>{tuya.error || `${tuya.local} de ${tuya.total} direto pela rede de casa. Os outros vão pela internet.`}</Status> : <Status ok={false}>Falta preencher TUYA_ACCESS_ID e TUYA_ACCESS_SECRET no arquivo .env do servidor.</Status>}
      </section>}
      {samsung && <SamsungTv status={samsung} notify={notify} />}
      {hidden.length > 0 && <section className="card stack"><h2>Aparelhos escondidos</h2>{hidden.map(device => <button type="button" key={device.id} onClick={() => open(device)}>{device.name}</button>)}</section>}
      <section className="card stack"><h2>Este aparelho</h2><div className="row">
        {document.fullscreenEnabled && <button type="button" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}><Maximize />Tela cheia</button>}
        <button type="button" onClick={logout}><LogOut />Sair</button>
      </div></section>
    </div>
  );
}
