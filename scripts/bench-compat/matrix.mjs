import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const upstreamCommit = '3ba6c9dff63e38084324306f23fd27513381f1be';
export const hostNames = ['electron', 'tauri', 'wkwebview'];
export const actionNames = [
  'left-click', 'right-click', 'double-click', 'type-text', 'type-submit',
  'press-key', 'hotkey', 'scroll', 'child-window', 'drag', 'editor-save'
];
const modes = ['background', 'foreground'];

export function e2eCatalog() {
  return hostNames.flatMap(host => actionNames.flatMap(action => {
    const targeting = action === 'drag' ? ['px'] : action === 'editor-save' ? ['ax'] : ['ax', 'px'];
    return targeting.flatMap(addressing => modes.map(delivery => ({
      suite: 'e2e', id: `${host}-${action}-${addressing}-${delivery}`, host, action, addressing, delivery
    })));
  }));
}

export const basicRunner = fileURLToPath(new URL('./basic.py', import.meta.url));
export const python = () => process.env.CU_COMPAT_PYTHON ?? 'python3';

export function basicCatalog() {
  const variants = JSON.parse(execFileSync(python(), ['-B', basicRunner, '--list'], { encoding: 'utf8' }));
  return variants.map(entry => ({
    ...entry, suite: 'basic', id: `${entry.task}-${entry.variant + 1}`, host: 'wkwebview', delivery: 'foreground'
  }));
}

export function selectCases(catalog, { suite = 'all', hosts, match, delivery, limit } = {}) {
  const selected = catalog.filter(entry =>
    (suite === 'all' || entry.suite === suite) &&
    (!hosts || hosts.has(entry.host)) &&
    (!delivery || entry.delivery === delivery) &&
    (!match || match.test(entry.id)));
  if (!selected.length) throw new Error('No benchmark cases match the filters');
  return selected.slice(0, limit);
}
