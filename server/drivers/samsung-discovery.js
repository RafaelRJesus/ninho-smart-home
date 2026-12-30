import dgram from 'node:dgram';

const TARGETS = ['urn:samsung.com:device:RemoteControlReceiver:1', 'urn:samsung.com:device:IPControlServer:1', 'urn:schemas-upnp-org:device:MediaRenderer:1'];

/** Pergunta à rede (SSDP) quem é TV e devolve os endereços que responderam. */
export function searchNetwork(waitMs = 3000) {
  return new Promise(resolve => {
    const found = new Set();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let timer;
    const finish = () => { clearTimeout(timer); try { socket.close(); } catch { /* já fechado */ } resolve([...found]); };
    timer = setTimeout(finish, waitMs);
    socket.on('message', (_message, remote) => found.add(remote.address));
    socket.on('error', finish);
    socket.bind(0, () => {
      for (const target of TARGETS) {
        const message = `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${target}\r\n\r\n`;
        socket.send(message, 1900, '239.255.255.250', () => {});
      }
    });
  });
}

/** Acorda um aparelho desligado pelo endereço físico (Wake-on-LAN). */
export function wake(mac, ip) {
  const address = Buffer.from(mac.replace(/[^0-9a-f]/gi, ''), 'hex');
  if (address.length !== 6) return;
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(address)]);
  const socket = dgram.createSocket('udp4');
  socket.on('error', () => socket.close());
  socket.bind(0, () => {
    socket.setBroadcast(true);
    const targets = ['255.255.255.255', ip.replace(/\d+$/, '255')];
    let pending = targets.length;
    for (const target of targets) socket.send(packet, 9, target, () => { pending -= 1; if (!pending) socket.close(); });
  });
}
