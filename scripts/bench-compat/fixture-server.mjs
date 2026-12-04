import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const hostPackages = new URL('./hosts/node_modules/', import.meta.url);

export async function waitFor(probe, description, milliseconds = 5000) {
  const deadline = performance.now() + milliseconds;
  do {
    const result = await probe();
    if (result) return result;
    await delay(50);
  } while (performance.now() < deadline);
  throw new Error(description);
}

async function basicAssets() {
  const [tailwind, icons] = await Promise.all([
    readFile(new URL('@tailwindcss/browser/dist/index.global.js', hostPackages)),
    readFile(new URL('@iconify-json/mdi/icons.json', hostPackages), 'utf8').then(JSON.parse)
  ]);
  // Only the pinned fixture's named icons are served. No CDN is needed.
  return { tailwind, icons };
}

export async function serveFixture(html, { basic = false } = {}) {
  const token = '/' + randomUUID();
  const assets = basic ? await basicAssets() : null;
  let journal;
  let pending;
  let ready = false;
  let nextId = 0;
  let stopping = false;

  const endpoint = name => token + '/' + name;
  const journalSetup = `<script>window.__CUA_E2E_FIXTURE_JOURNAL_URL=${JSON.stringify(endpoint('journal'))};</script>`;
  const iconNames = [...new Set(Array.from(html.matchAll(/mdi:([a-z0-9-]+)/g), match => match[1]))];
  const icons = Object.fromEntries(iconNames.map(name => [name, assets?.icons.icons[name]]));
  const iconScript = `
    const icons = ${JSON.stringify(icons)};
    customElements.define('iconify-icon', class extends HTMLElement {
      static observedAttributes = ['icon', 'class'];
      connectedCallback() { this.render(); }
      attributeChangedCallback() { this.render(); }
      render() {
        const icon = icons[this.getAttribute('icon')?.split(':')[1]];
        this.style.display = this.classList.contains('hidden') ? 'none' : 'inline-block';
        if (icon) this.innerHTML = '<svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 ' +
          (icon.width || 24) + ' ' + (icon.height || 24) + '" fill="currentColor">' + icon.body + '</svg>';
      }
    });`;
  const oracleScript = `
    window.addEventListener('load', async () => {
      const oracleWindow = new Proxy(window, { get: (target, key) =>
        ['screenX', 'screenY', 'screenLeft', 'screenTop'].includes(key) ? 0 :
          Reflect.get(target, key, target) });
      const urls = ${JSON.stringify([endpoint('read'), endpoint('result')])};
      for (;;) {
        try {
          const request = await fetch(urls[0]).then(response => response.json());
          if (request) {
            let result;
            try {
              const read = new Function('window', 'return (' + request.source + '\\n);');
              result = { value: read(oracleWindow) ?? null };
            } catch (error) { result = { error: String(error) }; }
            await fetch(urls[1], {method:'POST', body:JSON.stringify({id:request.id, ...result})});
          }
        } catch { /* A closed fixture tab ends the polling loop with its page. */ }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }, {once:true});`;
  const page = basic
    ? `<!doctype html><html><head><meta charset="utf-8">
      <script src="${endpoint('tailwind')}"></script><script>${iconScript}</script></head>
      <body>${html}<script>${oracleScript}</script></body></html>`
    : html.replace('</head>', journalSetup + '</head>');

  const server = createServer(async (request, response) => {
    const reply = (status, type, body = '') => {
      response.writeHead(status, {
        'Content-Type': type, 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'"
      });
      response.end(body);
    };
    const json = (status, value) => reply(status, 'application/json', JSON.stringify(value));
    try {
      if (request.method === 'GET' && request.url === token) return reply(200, 'text/html; charset=utf-8', page);
      if (request.method === 'GET' && assets && request.url === endpoint('tailwind')) {
        return reply(200, 'application/javascript', assets.tailwind);
      }
      if (request.method === 'GET' && basic && request.url === endpoint('read')) {
        ready = true;
        const command = pending?.sent ? null : pending?.command;
        if (command) pending.sent = true;
        return json(200, command ?? null);
      }
      const journalPost = !basic && request.url === endpoint('journal');
      const resultPost = basic && request.url === endpoint('result');
      if (request.method !== 'POST' || (!journalPost && !resultPost)) return json(404, null);
      let body = '';
      for await (const chunk of request) {
        body += chunk.toString();
        if (body.length > 262144) return json(413, null);
      }
      const value = JSON.parse(body);
      if (journalPost) {
        journal = value;
        ready = true;
      } else if (pending?.command.id === value.id) {
        const read = pending;
        pending = undefined;
        clearTimeout(read.timer);
        if (value.error) read.reject(new Error(value.error));
        else read.resolve(value.value);
      }
      return json(200, null);
    } catch {
      if (!response.headersSent) json(400, null);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}${token}`,
    ready: () => waitFor(() => ready, 'Fixture renderer did not publish readiness', 10000),
    journal: () => journal,
    read(source) {
      if (!basic || pending || stopping) throw new Error('Fixture read channel is unavailable');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending = undefined;
          reject(new Error('Fixture oracle did not reply'));
        }, 4000);
        pending = { command: { id: ++nextId, source }, resolve, reject, timer };
      });
    },
    async close() {
      stopping = true;
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Fixture closed'));
        pending = undefined;
      }
      const stopped = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await stopped;
    }
  };
}
