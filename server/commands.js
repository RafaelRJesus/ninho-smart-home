const normalize = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const TYPES = [
  ['light', /\b(luz|luzes|lampadas?)\b/],
  ['ac', /\b(ar|ar-condicionado|climatizador)\b/],
  ['tv', /\b(tv|tvs|televis(ao|oes))\b/],
  ['plug', /\btomadas?\b/],
];

/** Entende frases como "apague as luzes da sala" ou "ar do quarto em 22 graus", sem depender de internet. */
export function parseCommand(text, devices) {
  const input = normalize(text);
  const controls = {};
  if (/\b(deslig|apag)\w*/.test(input)) controls.power = false;
  else if (/\b(lig|acend)\w*/.test(input)) controls.power = true;
  const temperature = /\b(1[6-9]|2\d|30)\s*(?:graus|°)/.exec(input) || /\b(?:para|em)\s+(1[6-9]|2\d|30)\b(?!\s*%)/.exec(input);
  const brightness = /\bbrilho\b\D*(\d{1,3})/.exec(input);
  const volume = /\bvolume\b\D*(\d{1,3})/.exec(input);
  if (brightness) controls.brightness = Math.min(100, Number(brightness[1]));
  else if (volume) controls.volume = Math.min(100, Number(volume[1]));
  else if (temperature) controls.temperature = Number(temperature[1]);
  if (!Object.keys(controls).length) return { targets: [], controls };

  const named = devices
    .filter(device => new RegExp(`\\b${normalize(device.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(input))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const room = [...new Set(devices.map(device => device.room).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .find(name => input.includes(normalize(name)));
  const type = TYPES.find(([, pattern]) => pattern.test(input))?.[0];
  const all = /\b(tudo|todos|todas|casa toda|casa inteira)\b/.test(input);

  let targets = named ? [named] : [];
  if (!named && (room || type || all)) {
    targets = devices.filter(device => (!room || device.room === room) && (!type || device.type === type));
  }
  // Só entram aparelhos que realmente têm todos os controles pedidos.
  return { targets: targets.filter(device => Object.keys(controls).every(control => device.caps.includes(control))), controls };
}
