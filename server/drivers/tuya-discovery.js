import dgram from 'node:dgram';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MessageParser } = require('tuyapi/lib/message-parser');
const { UDP_KEY } = require('tuyapi/lib/config');

function read(message) {
  for (const version of ['3.3', '3.5']) {
    try {
      const payload = new MessageParser({ key: UDP_KEY, version }).parse(message)[0]?.payload;
      if (payload?.gwId && payload.ip) return { id: payload.gwId, ip: payload.ip, version: String(payload.version || '3.3') };
    } catch { /* anúncio de outra versão do protocolo */ }
  }
  return null;
}

/** Os aparelhos Tuya anunciam o próprio IP na rede a cada poucos segundos. Aqui só escutamos. */
export function listenForDevices(found) {
  const sockets = [6666, 6667].map(port => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('message', message => { const device = read(message); if (device) found(device); });
    socket.on('error', error => { console.error(`Busca local Tuya (porta ${port}): ${error.message}`); socket.close(); });
    socket.bind(port);
    socket.unref();
    return socket;
  });
  return () => sockets.forEach(socket => { try { socket.close(); } catch { /* já fechado */ } });
}
