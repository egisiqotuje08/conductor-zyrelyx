// tools/proxy-relay.mjs — local CONNECT relay so headless Chromium can reach
// the internet through this VM's authenticated egress proxy (Chromium cannot
// send Proxy-Authorization itself). Listens on 127.0.0.1:18080, chains to
// $https_proxy. Used only by tools/demo-capture.mjs.
import http from 'node:http';
import net from 'node:net';

const up = new URL(process.env.https_proxy);
const auth = 'Basic ' + Buffer.from(`${decodeURIComponent(up.username)}:${decodeURIComponent(up.password)}`).toString('base64');

const server = http.createServer((req, res) => { res.writeHead(405); res.end(); });
server.on('connect', (req, clientSocket, head) => {
  const upstream = net.connect(Number(up.port), up.hostname, () => {
    upstream.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\nProxy-Authorization: ${auth}\r\n\r\n`);
  });
  let buf = Buffer.alloc(0);
  upstream.on('data', function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    const idx = buf.indexOf('\r\n\r\n');
    if (idx === -1) return;
    const headStr = buf.slice(0, idx).toString();
    if (!/ 200 /.test(headStr.split('\r\n')[0])) { clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); upstream.destroy(); return; }
    upstream.off('data', onData);
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    const rest = buf.slice(idx + 4);
    if (rest.length) clientSocket.write(rest);
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on('error', () => clientSocket.destroy());
  clientSocket.on('error', () => upstream.destroy());
});
server.listen(18080, '127.0.0.1', () => console.log('relay on 127.0.0.1:18080'));
