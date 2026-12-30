/** Teclas do controle remoto que o app pode usar. Nada fora desta lista chega à TV. */
export const KEYS = {
  up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT', ok: 'KEY_ENTER',
  back: 'KEY_RETURN', home: 'KEY_HOME', guide: 'KEY_GUIDE', source: 'KEY_SOURCE',
  channelUp: 'KEY_CHUP', channelDown: 'KEY_CHDOWN', play: 'KEY_PLAY', pause: 'KEY_PAUSE',
};

/** O código de um app muda conforme o ano da TV: o mais novo vem primeiro. */
export const APPS = [
  ['Netflix', '3201907018807', '11101200001'],
  ['YouTube', '111299001912'],
  ['Globoplay', '3201908019022'],
  ['Prime Video', '3201910019365', '3201512006785'],
  ['Disney+', '3202204027038', '3202009021709', '3201901017640'],
  ['HBO Max', '3202301029760', '3201601007230'],
  ['Apple TV', '3201807016597'],
  ['Paramount+', '3202110025305', '3201710014981'],
  ['Telecine', '3201604009182'],
  ['Pluto TV', '3201808016802'],
  ['Spotify', '3201606009684'],
  ['Deezer', '3201608010191'],
  ['TIDAL', '3201805016367'],
  ['Twitch', '3202203026841'],
  ['Plex', '3201512006963'],
];
