import { fileURLToPath } from 'node:url';
import { connectRepl } from '../repl-client.mjs';
import { waitFor } from './fixture-server.mjs';

const mcp = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const literal = JSON.stringify;

// SDK opens the actual stdio MCP server. The launcher passes only this trial's target.
export async function openDriver(target, delivery) {
  const env = { ...process.env, CU_COMPAT_TARGET: literal({ ...target, delivery }) };
  for (const key of ['CU_BROKER_URL', 'CU_ALLOWED_BUNDLE_IDS', 'CU_PUBLIC_API_ONLY', 'CU_BACKGROUND_WITNESS_PID']) delete env[key];
  const repl = await connectRepl(env, mcp);
  try {
    const bind = await repl.client.callTool({ name: 'js', arguments: {
      code: `var app = await cua.getApp(${literal(target)}, {emit:false, autoObserve:false}); undefined`
    } });
    if (bind.isError) throw Object.assign(new Error(bind.content.map(entry => entry.text).join('\n')), { result: bind });
    return new Driver(repl);
  } catch (error) {
    await repl.client.close();
    throw error;
  }
}

export class Driver {
  constructor(repl) {
    this.repl = repl;
    this.calls = [];
  }

  async evaluate(expression) {
    try {
      const result = await this.repl.evaluate(expression);
      this.calls.push({ expression, result });
      return result;
    } catch (error) {
      this.calls.push({ expression, error: error.message });
      throw error;
    }
  }

  async element(...names) {
    const { nodes } = await this.evaluate('app.getAXNodes({emit:false, maxNodes:1200, maxDepth:25})');
    for (const name of names) {
      const matching = nodes.filter(node => [node.identifier, node.label, node.title].includes(name));
      const roles = matching.filter(node => !['AXStaticText', 'AXLayoutItem', 'AXUnknown'].includes(node.role));
      const candidates = roles.length ? roles : matching;
      if (candidates.length === 1) return candidates[0];
    }
    throw new Error(`No unique AX element for ${names.join(' / ')}`);
  }

  async pixels() {
    return this.evaluate('(async () => { await app.getScreenshot({emit:false}); return await app.getCoordinateInfo({emit:false}); })()');
  }

  async pointForElement(...names) {
    const { frame } = await this.element(...names);
    if (!frame || frame.width <= 0 || frame.height <= 0) throw new Error('AX target has no usable frame');
    const { scaleX, scaleY } = await this.pixels();
    return [(frame.x + frame.width / 2) * scaleX, (frame.y + frame.height / 2) * scaleY];
  }

  async pointInPage(x, y, viewport) {
    const { scaleX, scaleY, range } = await this.pixels();
    const width = range.maxXExclusive / scaleX;
    const height = range.maxYExclusive / scaleY;
    const chrome = height - viewport.height;
    if (Math.abs(width - viewport.width) > 2 || chrome < -1 || chrome > 80) {
      throw new Error(`Cannot map fixture viewport ${viewport.width}×${viewport.height} to window ${width}×${height}`);
    }
    if (x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) {
      throw new Error(`Fixture coordinate (${x}, ${y}) is outside the current viewport`);
    }
    return [x * scaleX, (y + chrome) * scaleY];
  }

  click(target, options = {}) {
    return this.evaluate(`app.click(${literal(target)}, ${literal(options)})`);
  }

  type(text, options = {}) {
    return this.evaluate(`app.typeText(${literal(text)}, ${literal(options)})`);
  }

  key(key) {
    return this.evaluate(`app.pressKey(${literal(key)}, {strategy:'event'})`);
  }

  async close() {
    try { await this.repl.client.callTool({ name: 'js_reset', arguments: {} }); }
    finally { await this.repl.client.close(); }
  }
}

const labels = {
  'border-click-target': ['border-click-target', 'click-target', 'Pointer target', 'Click target'],
  'txt-input': ['txt-input', 'Text input'],
  'keyboard-input': ['keyboard-input', 'Keyboard input'],
  'scroll-tall': ['scroll-tall'],
  'btn-open-child-window': ['btn-open-child-window', 'Open child window'],
  'editor-document': ['editor-document'],
  'editor-save': ['editor-save', 'editor-save Save', 'Save'],
  'drag-source': ['drag-source', 'Drag source'],
  'drop-target': ['drop-target', 'Drop target']
};

export async function runE2e(test, driver, fixture) {
  const px = test.addressing === 'px';
  const background = test.delivery === 'background';
  const locate = async id => px
    ? driver.pointForElement(...labels[id])
    : (await driver.element(...labels[id])).index;
  const click = async (id, options = {}) => driver.click(await locate(id), {
    strategy: px ? 'event' : 'auto', ...options
  });
  const focusField = async id => {
    if (px || !background) return click(id);
    return driver.evaluate(`app.performSecondaryAction(${await locate(id)}, 'focus')`);
  };
  const typeInto = async (id, text) => {
    await focusField(id);
    if (!px && background) {
      const { index } = await waitFor(async () => {
        const current = await driver.element(...labels[id]);
        return current.focused && current;
      }, `Background AX focus was not confirmed for ${id}`, 1500);
      return driver.type(text, { target: index });
    }
    return driver.type(text, { strategy: 'event' });
  };
  const expect = (predicate, message) => waitFor(() => predicate(fixture.journal()), message, 1800);
  const marker = (id, text) => expect(journal => journal?.[id]?.text === text, `Expected fixture marker ${text}`);
  const value = (id, text) => expect(journal => journal?.[id]?.value === text, `Expected ${id} value ${text}`);
  const text = `cua-${test.addressing}-${test.delivery}`;

  switch (test.action) {
    case 'left-click':
    case 'right-click':
    case 'double-click':
      await click('border-click-target', {
        mouseButton: test.action === 'right-click' ? 'right' : 'left',
        clickCount: test.action === 'double-click' ? 2 : 1
      });
      await marker('lbl-last-action', `last_action=${test.action.replace('-', '_')}`);
      await marker('lbl-click-count', `clicks=${test.action === 'double-click' ? 2 : 1}`);
      break;
    case 'type-text':
      await typeInto('txt-input', text);
      await marker('lbl-input-mirror', `mirror=${text}`);
      break;
    case 'type-submit':
      await typeInto('keyboard-input', text);
      await value('keyboard-input', text);
      if (!px && background) await focusField('keyboard-input');
      await driver.key('Return');
      await marker('keyboard-status', `key_state=submitted:${text}`);
      break;
    case 'press-key':
    case 'hotkey':
      await focusField('keyboard-input');
      await driver.key(test.action === 'press-key' ? 'Return' : 'Ctrl+Shift+h');
      await marker('keyboard-status', test.action === 'press-key' ? 'key_state=enter' : 'key_state=hotkey');
      break;
    case 'scroll':
      await driver.evaluate(`app.scroll(${literal(await locate('scroll-tall'))},'down',2)`);
      await expect(journal => journal?.['scroll-tall']?.clientHeight > 0 &&
        journal['scroll-tall'].scrollTop >= journal['scroll-tall'].clientHeight, 'Expected a viewport of actual scroll');
      break;
    case 'child-window':
      await click('btn-open-child-window');
      await marker('lbl-child-window-state', 'child_windows=1');
      break;
    case 'drag': {
      const from = await locate('drag-source');
      const to = await locate('drop-target');
      await driver.evaluate(`app.drag(${literal(from)},${literal(to)},{duration:0.4})`);
      await marker('drag-status', 'drag_status=dropped');
      break;
    }
    case 'editor-save': {
      const original = fixture.journal()['editor-document'].value;
      await typeInto('editor-document', text);
      const observed = await expect(journal => {
        const current = journal?.['editor-document']?.value;
        return typeof current === 'string' && current.length === original.length + text.length &&
          current.replace(text, '') === original && { current };
      }, 'Editor did not receive exactly one insertion');
      await click('editor-save');
      await marker('editor-status', `editor_status=saved:${observed.current}`);
      break;
    }
    default: throw new Error(`Unknown matrix action ${test.action}`);
  }
  if (['type-text', 'type-submit', 'press-key', 'hotkey'].includes(test.action)) await value('number-input', '42');
  return true;
}
