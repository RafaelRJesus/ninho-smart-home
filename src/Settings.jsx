import { useEffect, useState } from 'react';
import { LogOut, Maximize, RefreshCw } from 'lucide-react';
import { api, post } from './api.js';

function Status({ ok, children }) { return <p className="status" data-ok={ok}>{children}</p>; }

function Tuya({ status, notify, synced }) {
  const [userCode, setUserCode] = useState('');
  const [image, setImage] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');

  // Enquanto o QR Code está na tela, pergunta ao servidor se ele já foi lido.
  useEffect(() => {
    if (!image) return undefined;
    let timer;
    let active = true;
    const check = async () => {
      try {
        const { linked } = await api('/smart-life');
        if (!active) return;
        if (linked) {
          setImage(null);
          setUserCode('');
          setAdding(false);
          setBusy('sync');
          try { synced(await post('/sync')); } catch (error) { notify(error.message); }
          setBusy('');
          return;
        }
      } catch (error) {
        if (!active) return;
        if (error.status === 410) { setImage(null); notify(error.message); return; }
      }
      timer = setTimeout(check, 2000);
    };
    timer = setTimeout(check, 2000);
    return () => { active = false; clearTimeout(timer); };
  }, [image]);

  const ask = async event => {
    event.preventDefault();
    setBusy('ask');
    try { setImage((await post('/smart-life', { userCode })).image); } catch (error) { notify(error.message); }
    setBusy('');
  };
  const forget = async account => {
    if (!window.confirm(`Desconectar ${account.name}? Os aparelhos já encontrados continuam funcionando pela rede de casa até você procurar de novo.`)) return;
    try { await api(`/smart-life/${encodeURIComponent(account.id)}`, { method: 'DELETE' }); } catch (error) { notify(error.message); }
  };
  const showForm = adding || status.accounts.length === 0;
  return (
    <section className="card stack">
      <h2>Tuya / Ekaza</h2>
      {status.error && <Status ok={false}>{status.error}</Status>}
      {!status.error && status.total > 0 && <Status ok>{`${status.local} de ${status.total} direto pela rede de casa. Os outros vão pela internet.`}</Status>}
      {busy === 'sync' && <p className="hint" role="status">Buscando os aparelhos…</p>}
      {status.accounts.map(account => <div key={account.id} className="tv"><span>{account.name}<small>{account.devices} {account.devices === 1 ? 'aparelho' : 'aparelhos'}</small></span><button type="button" onClick={() => forget(account)}>Desconectar</button></div>)}
      {image && <div className="qr stack"><img src={image} alt="QR Code para ler com o aplicativo" /><p>Leia com o <b>mesmo aplicativo</b> de onde veio o código e confirme.</p><button type="button" onClick={() => setImage(null)}>Cancelar</button></div>}
      {!image && showForm && <form className="stack" onSubmit={ask}>
        <label>Código do usuário do aplicativo<input value={userCode} required maxLength="24" autoComplete="off" autoCapitalize="off" spellCheck="false" onChange={event => setUserCode(event.target.value)} /></label>
        <p className="hint">No Smart Life: Eu, engrenagem, Conta e segurança, Código do usuário.</p>
        <button type="submit" className="primary" disabled={Boolean(busy)}>{busy === 'ask' ? 'Gerando…' : 'Gerar QR Code'}</button>
      </form>}
      {!image && !showForm && <button type="button" onClick={() => setAdding(true)}>Adicionar outra conta</button>}
    </section>
  );
}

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

function Hue({ status, notify }) {
  const [ip, setIp] = useState('');
  const [busy, setBusy] = useState(false);
  const pair = async event => {
    event.preventDefault();
    setBusy(true);
    try { await post('/hue/pair', { ip }); setIp(''); } catch (error) { notify(error.message); }
    setBusy(false);
  };
  const forget = async () => {
    if (!window.confirm('Desconectar a ponte Hue? As lâmpadas saem do Ninho.')) return;
    try { await api('/hue', { method: 'DELETE' }); } catch (error) { notify(error.message); }
  };
  return (
    <section className="card stack">
      <h2>Philips Hue</h2>
      {status.configured
        ? <><Status ok>{`Ponte conectada (${status.bridge}).`}</Status><button type="button" onClick={forget}>Desconectar</button></>
        : <form className="stack" onSubmit={pair}>
            <label>IP da ponte Hue<input value={ip} required placeholder="192.168.10.2" autoComplete="off" onChange={event => setIp(event.target.value)} /></label>
            <p className="hint">No app Philips Hue: Configurações, Ponte, para ver o IP. Aperte o botão redondo em cima da ponte e clique em Parear em até 30 segundos.</p>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Pareando…' : 'Parear'}</button>
          </form>}
    </section>
  );
}

function Cameras({ status, notify }) {
  const [form, setForm] = useState({ name: '', ip: '', key: '', stream: 'sub' });
  const [busy, setBusy] = useState(false);
  const add = async event => {
    event.preventDefault();
    setBusy(true);
    try { await post('/cameras', form); setForm({ name: '', ip: '', key: '', stream: 'sub' }); } catch (error) { notify(error.message); }
    setBusy(false);
  };
  const remove = async cam => {
    if (!window.confirm(`Remover a câmera ${cam.name}?`)) return;
    try { await api(`/cameras/${encodeURIComponent(cam.id)}`, { method: 'DELETE' }); } catch (error) { notify(error.message); }
  };
  return (
    <section className="card stack">
      <h2>Câmeras</h2>
      {!status.ffmpeg && <Status ok={false}>Para ver as câmeras, instale o ffmpeg no computador. No Mac: abra o Terminal e rode brew install ffmpeg, depois reinicie o Ninho.</Status>}
      {status.cameras.map(cam => <div key={cam.id} className="tv"><span>{cam.name}</span><button type="button" onClick={() => remove(cam)}>Remover</button></div>)}
      <form className="stack" onSubmit={add}>
        <label>Nome<input value={form.name} required maxLength="60" placeholder="Câmera da sala" onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label>Endereço IP da câmera<input value={form.ip} required placeholder="192.168.10.50" autoComplete="off" onChange={event => setForm({ ...form, ip: event.target.value })} /></label>
        <label>Chave de acesso<input type="password" value={form.key} required autoComplete="off" onChange={event => setForm({ ...form, key: event.target.value })} /></label>
        <label>Qualidade<select value={form.stream} onChange={event => setForm({ ...form, stream: event.target.value })}><option value="sub">Leve (mais fluida)</option><option value="main">Alta</option></select></label>
        <p className="hint">Usuário admin + a chave de acesso da etiqueta da câmera. No app Mibo, ligue o ONVIF (Configurações, Avançado) e deixe a câmera na mesma rede do Ninho.</p>
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Adicionando…' : 'Adicionar câmera'}</button>
      </form>
    </section>
  );
}

function Screen() {
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('ninho-theme') || 'auto'; } catch { return 'auto'; } });
  const [panel, setPanel] = useState(() => { try { return localStorage.getItem('ninho-panel') === 'on'; } catch { return false; } });
  const [effects, setEffects] = useState(() => { try { return localStorage.getItem('ninho-effects') || 'off'; } catch { return 'off'; } });
  const chooseEffects = value => {
    setEffects(value);
    try { localStorage.setItem('ninho-effects', value); } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent('ninho-effects', { detail: value }));
  };
  const chooseTheme = value => {
    setTheme(value);
    const root = document.documentElement;
    try { localStorage.setItem('ninho-theme', value); } catch { /* ignore */ }
    if (value === 'auto') delete root.dataset.theme; else root.dataset.theme = value;
  };
  const togglePanel = on => {
    setPanel(on);
    const root = document.documentElement;
    try { localStorage.setItem('ninho-panel', on ? 'on' : 'off'); } catch { /* ignore */ }
    if (on) { root.dataset.panel = 'on'; document.documentElement.requestFullscreen?.().catch(() => {}); } else { delete root.dataset.panel; if (document.fullscreenElement) document.exitFullscreen(); }
  };
  return (
    <section className="card stack">
      <h2>Tela</h2>
      <label>Tema<select value={theme} onChange={event => chooseTheme(event.target.value)}><option value="auto">Automático (segue o sistema)</option><option value="dark">Escuro</option><option value="light">Claro</option></select></label>
      <label className="check"><input type="checkbox" checked={panel} onChange={event => togglePanel(event.target.checked)} />Modo painel de parede (tela cheia, botões maiores)</label>
      <label>Brilho dos aparelhos no mapa<select value={effects} onChange={event => chooseEffects(event.target.value)}><option value="off">Desligado</option><option value="soft">Suave</option><option value="full">Completo</option></select></label>
    </section>
  );
}

export function Settings({ home, notify, open, logout }) {
  const [busy, setBusy] = useState(false);
  const { tuya, samsung, camera, hue, demo } = home.integrations;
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
      {tuya && <Tuya status={tuya} notify={notify} synced={synced} />}
      {samsung && <SamsungTv status={samsung} notify={notify} />}
      {camera && <Cameras status={camera} notify={notify} />}
      {hue && <Hue status={hue} notify={notify} />}
      <Screen />
      {hidden.length > 0 && <section className="card stack"><h2>Aparelhos escondidos</h2>{hidden.map(device => <button type="button" key={device.id} onClick={() => open(device)}>{device.name}</button>)}</section>}
      <section className="card stack"><h2>Rede</h2>
        <label className="check"><input type="checkbox" checked={Boolean(home.localOnly)} onChange={async event => { try { await api('/network', { method: 'PATCH', body: { localOnly: event.target.checked } }); } catch (error) { notify(error.message); } }} />Só pela rede de casa (sem internet)</label>
        <Status ok={Boolean(home.localOnly)}>{home.localOnly ? 'O Ninho controla tudo pela sua rede e nunca usa a internet. Para adicionar aparelhos novos, desligue um instante.' : 'O controle já é direto pela rede de casa; a internet entra só como reserva quando um aparelho não responde.'}</Status>
      </section>
      <section className="card stack"><h2>Este aparelho</h2><div className="row">
        {document.fullscreenEnabled && <button type="button" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}><Maximize />Tela cheia</button>}
        <button type="button" onClick={logout}><LogOut />Sair</button>
      </div></section>
    </div>
  );
}
