import { Lightbulb, Snowflake, Tv, Video } from 'lucide-react';

export const TYPES = { light: 'Luz', plug: 'Tomada', usb: 'USB', usbc: 'USB-C', switch: 'Interruptor', ac: 'Ar-condicionado', tv: 'TV', camera: 'Câmera' };
export const WALL_TYPES = ['tv', 'ac', 'switch', 'camera'];
export const MODES = { auto: 'Auto', cool: 'Frio', heat: 'Quente', dry: 'Secar', wind: 'Vento', fan: 'Vento' };

// Desenhos próprios no estilo dos equipamentos (tomada padrão BR, portas USB/USB-C, tecla).
const svg = ({ size, ...props }) => ({
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
  width: size || 24, height: size || 24, ...props,
});
const dot = (cx, cy) => <circle cx={cx} cy={cy} r="1.15" fill="currentColor" stroke="none" />;

const Tomada = props => <svg {...svg(props)}><rect x="3.5" y="3.5" width="17" height="17" rx="5" />{dot(9, 10.5)}{dot(15, 10.5)}{dot(12, 15.5)}</svg>;
const Regua = props => <svg {...svg(props)}><rect x="2" y="8" width="20" height="8" rx="2.2" />{dot(7, 12)}{dot(12, 12)}{dot(17, 12)}</svg>;
const Usb = props => <svg {...svg(props)}><rect x="3" y="7" width="18" height="10" rx="2" /><rect x="6.5" y="10" width="8.5" height="4" rx="1" fill="currentColor" stroke="none" /></svg>;
const UsbC = props => <svg {...svg(props)}><rect x="3" y="8.5" width="18" height="7" rx="3.5" /></svg>;
const Interruptor = props => <svg {...svg(props)}><rect x="5.5" y="3.5" width="13" height="17" rx="2.2" /><rect x="8.5" y="6.5" width="7" height="11" rx="1.5" /><line x1="8.5" y1="12" x2="15.5" y2="12" /></svg>;

const ICONS = { light: Lightbulb, plug: Tomada, usb: Usb, usbc: UsbC, switch: Interruptor, ac: Snowflake, tv: Tv, outlet: Regua, camera: Video };

export function DeviceIcon({ type, ...props }) {
  const Icon = ICONS[type] || Tomada;
  return <Icon aria-hidden="true" {...props} />;
}

export function describeState({ type, state }) {
  if (!state.online) return 'Sem conexão';
  if (type === 'camera') return 'Ao vivo';
  if (!state.power) return type === 'light' ? 'Apagada' : 'Em espera';
  if (type === 'ac' && state.temperature) return `${state.temperature}° · ${MODES[state.mode] || 'Ligado'}`;
  if (type === 'tv' && state.volume !== undefined) return state.mute ? 'Sem som' : `Volume ${state.volume}`;
  if (type === 'light') return state.brightness === undefined ? 'Acesa' : `Acesa · ${state.brightness}%`;
  return 'Ligado';
}
