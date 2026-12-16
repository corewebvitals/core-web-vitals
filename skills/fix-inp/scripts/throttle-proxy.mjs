// One shared slow line for everything the browser loads: the page, its prerenders, its prefetches.
//
// Chrome's DevTools throttling (what Puppeteer's emulateNetworkConditions and Lighthouse's "devtools" mode use) works
// per page: every prerendered page gets its own throttled line, so a prerender looks free. A phone has one line. This
// proxy is that line: Chrome runs with --proxy-server pointing here, every HTTPS connection goes through CONNECT, and
// all bytes share one download and one upload budget, packet by packet, round-robin over the connections, with the
// round-trip time split over both directions.
//
//   node bench/throttle-proxy.mjs [port] [down Mbit/s] [up Mbit/s] [rtt ms]
//   defaults: 8899, 1.6, 0.75, 150 (Lighthouse's "slow 4G")
//
// Backpressure: when a connection has more than 32 kB waiting, the proxy stops reading from that side, so the server
// (or the browser) holds the rest, as it would behind a real slow link.
import net from 'node:net';

const port = Number(process.argv[2] || 8899);
const down = (Number(process.argv[3] || 1.6) * 1024 * 1024) / 8; // bytes per second, as Puppeteer's profile
const up = (Number(process.argv[4] || 0.75) * 1024 * 1024) / 8;
const oneWay = Number(process.argv[5] || 150) / 2;
const PACKET = 1400;
const HIGH_WATER = 32 * 1024;

// One direction of the line: per-connection queues, served round-robin at the line rate. Each packet is delivered
// oneWay ms after it left the line, in order: one delivery queue and one timer per connection (separate timers per
// packet can fire out of order within a millisecond, and reordered bytes break TLS).
function line(rate) {
  const flows = new Set();
  let busyUntil = 0;
  let timer = null;
  const deliver = (f) => {
    f.timer = null;
    const now = performance.now();
    while (f.out.length && f.out[0][0] <= now + 0.5) { const [, packet] = f.out.shift(); if (!f.to.destroyed) f.to.write(packet); }
    if (f.out.length) f.timer = setTimeout(() => deliver(f), Math.max(0, f.out[0][0] - now));
    else if (f.ended && !f.queue.length) f.to.end();
  };
  const pump = () => {
    timer = null;
    const now = performance.now();
    for (const f of [...flows]) {
      if (busyUntil > now + 2) break;
      const packet = f.queue.shift();
      flows.delete(f);
      if (!packet) continue;
      f.queued -= packet.length;
      busyUntil = Math.max(busyUntil, now) + (packet.length / rate) * 1000;
      f.out.push([busyUntil + oneWay, packet]);
      if (!f.timer) f.timer = setTimeout(() => deliver(f), Math.max(0, busyUntil + oneWay - now));
      if (f.queued < HIGH_WATER && f.from.isPaused()) f.from.resume();
      if (f.queue.length) flows.add(f); // round-robin: back of the line
    }
    if (flows.size) timer = setTimeout(pump, Math.max(0, busyUntil - performance.now()));
  };
  return {
    flow(from, to) {
      const f = { from, to, queue: [], queued: 0, out: [], timer: null, ended: false };
      from.on('data', (buf) => {
        for (let i = 0; i < buf.length; i += PACKET) f.queue.push(buf.subarray(i, i + PACKET));
        f.queued += buf.length;
        flows.add(f);
        if (f.queued > HIGH_WATER) from.pause();
        if (!timer) timer = setTimeout(pump, 0);
      });
      from.on('end', () => {
        f.ended = true;
        if (!f.queue.length && !f.out.length && !f.timer) to.end();
      });
      from.resume();
    },
  };
}

const downLine = line(down);
const upLine = line(up);

net.createServer((client) => {
  client.once('data', (head) => {
    client.pause(); // nothing may slip past before the tunnel is attached
    const m = /^CONNECT ([^:\s]+):(\d+) HTTP/.exec(head.toString('latin1'));
    if (!m) return client.destroy(); // only HTTPS tunnels; the test sites are all HTTPS
    const server = net.connect(Number(m[2]), m[1]);
    server.pause();
    server.once('connect', () => {
      // the CONNECT answer itself crosses the line once: one round trip before TLS can start
      setTimeout(() => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upLine.flow(client, server);
        downLine.flow(server, client);
      }, oneWay * 2);
    });
    const close = () => { client.destroy(); server.destroy(); };
    server.on('error', close);
    client.on('error', close);
  });
}).listen(port, '127.0.0.1', () => console.log(`throttle proxy on 127.0.0.1:${port}: ${(down * 8 / 1024 / 1024).toFixed(2)} Mbit/s down, ${(up * 8 / 1024 / 1024).toFixed(2)} up, ${oneWay * 2} ms round trip, one shared line`));
