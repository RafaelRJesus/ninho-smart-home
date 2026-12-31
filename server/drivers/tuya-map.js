const SWITCH = /^switch(_\d+)?$|^switch_led$/;
const CODES = {
  brightness: ['bright_value_v2', 'bright_value'],
  temperature: ['temp_set'],
  warmth: ['temp_value_v2', 'temp_value'],
  color: ['colour_data_v2', 'colour_data'],
};

const scaleOf = spec => 10 ** Number(spec?.scale || 0);
const hex = (n, width) => Math.round(n).toString(16).padStart(width, '0');

// colour_data da Tuya: matiz (4 hex, 0–360) + saturação + valor. A largura muda entre v1 e v2.
function colourHex(code, hue) {
  const h = ((hue % 360) + 360) % 360;
  return code.endsWith('_v2') ? hex(h, 4) + hex(1000, 4) + hex(1000, 4) : hex(h, 4) + hex(255, 2) + hex(255, 2);
}
const hueFromColour = raw => (typeof raw === 'string' && raw.length >= 4 ? parseInt(raw.slice(0, 4), 16) % 360 : undefined);

function typeOf(category = '', props) {
  const has = code => props.some(prop => prop.code === code);
  if (has('temp_set') || /^(kt|wk)/.test(category)) return 'ac';
  if (/^(cz|pc)/.test(category)) return 'plug';
  // Interruptores de parede (kg, tdq) quase sempre comandam luz; dá para trocar o tipo no app.
  if (has('switch_led') || /^(kg|tdq|dj|xdd|fwl|dd|tgkg|tgq)/.test(category)) return 'light';
  return 'plug';
}

/**
 * Transforma um aparelho Tuya em um ou mais dispositivos do Ninho.
 * Um interruptor de três teclas vira três dispositivos, cada um com o próprio cômodo e posição.
 */
export function describe(item, props) {
  const switches = props.filter(prop => SWITCH.test(prop.code));
  const name = item.customName || item.name || 'Aparelho Tuya';
  const type = typeOf(item.category, props);
  if (switches.length > 1) {
    return switches.map((prop, index) => ({
      id: `tuya:${item.id}:${prop.code}`, provider: 'tuya', externalId: item.id, channel: prop.code,
      name: `${name} ${index + 1}`, type, caps: ['power'],
    }));
  }
  const caps = Object.keys(CODES).filter(control => CODES[control].some(code => props.some(prop => prop.code === code)));
  if (switches.length) caps.unshift('power');
  if (!caps.length) return [];
  return [{ id: `tuya:${item.id}`, provider: 'tuya', externalId: item.id, channel: switches[0]?.code || null, name, type, caps }];
}

const propFor = (device, control, props) => control === 'power'
  ? props.find(prop => prop.code === device.channel)
  : CODES[control]?.map(code => props.find(prop => prop.code === code)).find(Boolean);

/** Controles do Ninho -> valores que o aparelho entende. */
export function encode(device, controls, props) {
  const workMode = props.find(prop => prop.code === 'work_mode' || prop.code === 'work_mode_v2');
  return Object.entries(controls).flatMap(([control, value]) => {
    const prop = propFor(device, control, props);
    if (!prop) throw new Error(`Controle ${control} não encontrado no aparelho.`);
    if (control === 'brightness') {
      const { min = 10, max = 1000 } = prop.spec;
      return [{ ...prop, value: Math.round(Number(min) + (value / 100) * (max - min)) }];
    }
    if (control === 'temperature') return [{ ...prop, value: Math.round(value * scaleOf(prop.spec)) }];
    if (control === 'warmth') {
      const { min = 0, max = 1000 } = prop.spec;
      const cmds = [{ ...prop, value: Math.round(Number(min) + (value / 100) * (max - min)) }];
      if (workMode) cmds.push({ ...workMode, value: 'white' }); // tom de cor = modo branco
      return cmds;
    }
    if (control === 'color') {
      const cmds = [{ ...prop, value: colourHex(prop.code, value) }];
      if (workMode) cmds.push({ ...workMode, value: 'colour' }); // cor = modo colorido
      return cmds;
    }
    return [{ ...prop, value }];
  });
}

/** Valores do aparelho ({código: valor}) -> estado do Ninho. Ignora o que não veio. */
export function decode(device, values, props) {
  const state = {};
  for (const control of device.caps) {
    const prop = propFor(device, control, props);
    const raw = prop && values[prop.code];
    if (raw === undefined || raw === null) continue;
    if (control === 'power') state.power = Boolean(raw);
    if (control === 'temperature') state.temperature = raw / scaleOf(prop.spec);
    if (control === 'brightness') {
      const { min = 10, max = 1000 } = prop.spec;
      state.brightness = Math.max(0, Math.min(100, Math.round(((raw - min) / (max - min)) * 100)));
    }
    if (control === 'warmth') {
      const { min = 0, max = 1000 } = prop.spec;
      state.warmth = Math.max(0, Math.min(100, Math.round(((raw - min) / (max - min)) * 100)));
    }
    if (control === 'color') { const hue = hueFromColour(raw); if (hue !== undefined) state.color = hue; }
  }
  const meter = props.find(prop => prop.code === 'cur_power');
  if (meter && values[meter.code] !== undefined && values[meter.code] !== null) state.watts = Math.max(0, Math.round(Number(values[meter.code]) / scaleOf(meter.spec)));
  return state;
}
