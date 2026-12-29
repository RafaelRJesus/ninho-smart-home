import { useState } from 'react';
import { LogOut, Maximize, RefreshCw } from 'lucide-react';
import { api, post } from './api.js';

function Status({ ok, children }) { return <p className="status" data-ok={ok}>{children}</p>; }

function Samsung({ status, notify, synced }) {
  const [code, setCode] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const authorize = async () => {
    const tab = window.open('', '_blank'); // aberto já no toque, senão o navegador bloqueia
    try { const { url } = await api('/smartthings/authorize'); if (tab) tab.location = url; else window.location = url; setOpen(true); } catch (error) { tab?.close(); notify(error.message); }
  };
  const link = async event => {
    event.preventDefault();
    setBusy(true);
    try { synced(await post('/smartthings/link', { code })); setCode(''); setOpen(false); } catch (error) { notify(error.message); }
    setBusy(false);
  };
  return (
    <section className="card stack">
      <h2>Samsung (SmartThings)</h2>
      {!status.configured && <Status ok={false}>Falta preencher SMARTTHINGS_CLIENT_ID e SMARTTHINGS_CLIENT_SECRET no arquivo .env do servidor.</Status>}
      {status.configured && !status.linked && <Status ok={false}>Falta autorizar o Ninho na sua conta Samsung.</Status>}
      {status.linked && <Status ok={!status.error}>{status.error || 'Conectada.'}</Status>}
      {status.configured && <button type="button" onClick={authorize}>{status.linked ? 'Autorizar de novo' : 'Autorizar conta Samsung'}</button>}
      {open && <form className="stack" onSubmit={link}><label>Depois de autorizar, copie o endereço da página que abriu e cole aqui<input value={code} required onChange={event => setCode(event.target.value)} placeholder="https://httpbin.org/get?code=…" /></label><button type="submit" className="primary" disabled={busy}>{busy ? 'Conectando…' : 'Conectar'}</button></form>}
    </section>
  );
}

export function Settings({ home, notify, open, logout }) {
  const [busy, setBusy] = useState(false);
  const { tuya, smartthings, demo } = home.integrations;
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
      {smartthings && <Samsung status={smartthings} notify={notify} synced={synced} />}
      {hidden.length > 0 && <section className="card stack"><h2>Aparelhos escondidos</h2>{hidden.map(device => <button type="button" key={device.id} onClick={() => open(device)}>{device.name}</button>)}</section>}
      <section className="card stack"><h2>Este aparelho</h2><div className="row">
        {document.fullscreenEnabled && <button type="button" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}><Maximize />Tela cheia</button>}
        <button type="button" onClick={logout}><LogOut />Sair</button>
      </div></section>
    </div>
  );
}
