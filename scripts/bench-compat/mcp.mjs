import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Bridge } from '../../src/bridge.mjs';
import { createServer } from '../../src/server.mjs';
import { createScopedRequest } from '../bench-v2/mcp.mjs';
import { createGuiValidator } from '../bench-v2/guard.mjs';

const { pid, windowId, delivery } = JSON.parse(process.env.CU_COMPAT_TARGET ?? '{}');
const target = { pid, windowId };
if (!Object.values(target).every(n => Number.isSafeInteger(n) && n > 0) ||
    !['background', 'foreground'].includes(delivery)) throw new Error('Invalid compatibility target');

const foreground = delivery === 'foreground';
const bridge = new Bridge({
  env: { ...process.env, CU_ENABLE_FOREGROUND: foreground ? '1' : '0',
    CU_ENABLE_CLIPBOARD: '0', CU_EXPERIMENTAL_APPKIT_FOCUS: '0',
    CU_EXPERIMENTAL_APPKIT_KEY_BUNDLE_IDS: '', CU_EXPERIMENTAL_APPKIT_CLICK_BUNDLE_IDS: '' },
  timeoutMs: 10000
});
const input = new Set(['click', 'drag', 'key', 'scroll', 'type_text']);
const request = bridge.request.bind(bridge);
// The public app methods default to background. The benchmark-only server
// maps the selected foreground rows to the helper's explicit foreground route.
bridge.request = createScopedRequest((method, params, options) => {
  if (params.windowId !== undefined && params.windowId !== target.windowId) {
    throw new Error('Only the exact owned compatibility window is in scope');
  }
  if (foreground && input.has(method)) {
    params = { ...params, mode: 'foreground' };
    if (method === 'type_text' || method === 'key') params.strategy = 'auto';
  }
  return request(method, params, options);
}, [target]);

const { server, runtime } = createServer(bridge, { validateCode: createGuiValidator() });
const shutdown = async () => { await runtime.close(); await server.close(); };
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void shutdown().finally(() => process.exit(0)));
}
process.stdin.once('end', () => void shutdown());
await server.connect(new StdioServerTransport());
