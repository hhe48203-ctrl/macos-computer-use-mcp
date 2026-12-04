import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { basicRunner, python } from './matrix.mjs';

const json = JSON.stringify;

export async function runBasic(test, launch) {
  const worker = spawn(python(), ['-B', basicRunner, test.task, String(test.variant)],
    { stdio: ['pipe', 'pipe', 'pipe'] });
  worker.stdin.on('error', () => {}); // The task can terminate before a failed request is answered.
  let stderr = '';
  worker.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
  const closed = once(worker, 'close');
  const lines = createInterface({ input: worker.stdout, crlfDelay: Infinity });
  let result;
  let session;
  const reads = [];
  try {
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (!message.method) {
        if (!Array.isArray(message.score) || !message.score.length ||
            !message.score.every(score => typeof score === 'number' && score >= 0 && score <= 1)) {
          throw new Error('Invalid Basic evaluator output');
        }
        result = message;
        continue;
      }
      try {
        if (message.method === 'launch') {
          if (session) throw new Error('A Basic variant can launch only one owned window');
          session = await launch(message);
          worker.stdin.write(json({ result: true }) + '\n');
        } else {
          if (!session) throw new Error('Basic task has no owned window');
          const value = await handle(session, message) ?? null;
          if (message.method === 'read') reads.push({ source: message.source, value });
          worker.stdin.write(json({ result: value }) + '\n');
        }
      } catch (error) {
        worker.stdin.write(json({ error: error.message }) + '\n');
      }
    }
    const [status] = await closed;
    if (status !== 0 || !result) throw new Error(`Basic evaluator exited without a score: ${stderr.trim() || status}`);
    return { ...result, reads };
  } finally {
    lines.close();
    if (worker.exitCode === null) worker.kill('SIGTERM');
  }
}

const viewportScript = '({width:window.innerWidth,height:window.innerHeight})';

async function handle({ fixture, driver }, { method, source, selector, action }) {
  if (method === 'read') return fixture.read(source);
  const viewport = await fixture.read(viewportScript);
  const point = (x, y) => driver.pointInPage(x, y, viewport);
  if (method === 'click') {
    const locate = () => fixture.read(`(() => {
      const el = document.querySelector(${json(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {tag:el.tagName, index:el.index, selected:el.parentElement?.selectedIndex,
        x:r.left+r.width/2, y:r.top+r.height/2, visible:r.width>0 && r.height>0};
    })()`);
    let element = await locate();
    if (!element) throw new Error(`Basic selector did not find ${selector}`);
    if (element.tag === 'OPTION') {
      // macOS exposes native select options in a transient menu rather than
      // at a DOM rectangle. Navigate from the current choice via real keys.
      const delta = element.index - element.selected;
      for (let step = 0; step < Math.abs(delta); step++) await driver.key(delta > 0 ? 'Down' : 'Up');
      return driver.key('Return');
    }
    if (!element.visible) throw new Error(`Basic selector has no visible area: ${selector}`);
    // The upstream click helper scrolls off-screen targets into view. In this
    // port, scroll with the driver and re-read the position before clicking.
    for (let step = 0; step < 4 && (element.y < 0 || element.y >= viewport.height); step++) {
      const center = await point(viewport.width / 2, viewport.height / 2);
      await driver.evaluate(`app.scroll(${json(center)},${json(element.y < 0 ? 'up' : 'down')},0.65)`);
      const next = await locate();
      if (!next?.visible || next.y === element.y) break;
      element = next;
    }
    return driver.click(await point(element.x, element.y), { strategy: 'event' });
  }
  if (method !== 'action') throw new Error(`Unknown Basic request ${method}`);
  switch (action.kind) {
    case 'DragAction': {
      const from = await point(action.from_x, action.from_y);
      const to = await point(action.to_x, action.to_y);
      return driver.evaluate(`app.drag(${json(from)},${json(to)},${json({ duration: action.duration })})`);
    }
    case 'RightClickAction':
      return driver.click(await point(action.x, action.y), { mouseButton: 'right', strategy: 'event' });
    case 'TypeAction':
      return driver.type(String(action.text), { strategy: 'event' });
    case 'KeyAction':
      return driver.key(action.key);
    default:
      throw new Error(`Unknown Basic action ${action.kind}`);
  }
}
