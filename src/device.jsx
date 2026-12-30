import { Cable, Lightbulb, PlugZap, Snowflake, ToggleRight, Tv, Usb } from 'lucide-react';

export const TYPES = { light: 'Luz', plug: 'Tomada', usb: 'USB', usbc: 'USB-C', switch: 'Interruptor', ac: 'Ar-condicionado', tv: 'TV' };
export const WALL_TYPES = ['tv', 'ac', 'switch'];
export const MODES = { auto: 'Auto', cool: 'Frio', heat: 'Quente', dry: 'Secar', wind: 'Vento', fan: 'Vento' };
const ICONS = { light: Lightbulb, plug: PlugZap, usb: Usb, usbc: Cable, switch: ToggleRight, ac: Snowflake, tv: Tv, outlet: PlugZap };

export function DeviceIcon({ type, ...props }) {
  const Icon = ICONS[type] || PlugZap;
  return <Icon aria-hidden="true" {...props} />;
}

export function describeState({ type, state }) {
  if (!state.online) return 'Sem conexão';
  if (!state.power) return type === 'light' ? 'Apagada' : 'Em espera';
  if (type === 'ac' && state.temperature) return `${state.temperature}° · ${MODES[state.mode] || 'Ligado'}`;
  if (type === 'tv' && state.volume !== undefined) return state.mute ? 'Sem som' : `Volume ${state.volume}`;
  if (type === 'light') return state.brightness === undefined ? 'Acesa' : `Acesa · ${state.brightness}%`;
  return 'Ligado';
}
