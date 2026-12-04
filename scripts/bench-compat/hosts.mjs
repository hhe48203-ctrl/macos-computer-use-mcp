import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sources = path.join(root, 'scripts/bench-compat/hosts');
export const buildDir = path.join(root, '.build/cua-compat');
const wt = path.join(buildDir, 'CUA Compatibility WebKit.app');
const ta = path.join(buildDir, 'CUA Compatibility Tauri.app');
const binary = bundle => path.join(bundle, 'Contents/MacOS/fixture');
const electron = path.join(sources, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const webAssets = path.join(sources, 'node_modules/@tailwindcss/browser/dist/index.global.js');
const executables = { wkwebview: binary(wt), tauri: binary(ta), electron };

function exec(command, args, cwd = root) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

function stage(bundle, name, build) {
  const executable = binary(bundle);
  mkdirSync(path.dirname(executable), { recursive: true });
  writeFileSync(path.join(bundle, 'Contents/Info.plist'), `<?xml version="1.0"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>fixture</string>
<key>CFBundleIdentifier</key><string>io.local.computeruse.compat-${name.toLowerCase()}</string>
<key>CFBundleName</key><string>CUA Compatibility ${name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>`);
  build(executable);
  exec('/usr/bin/codesign', ['--force', '--sign', '-', bundle]);
}

export function prepareHosts(hosts, { basic = false } = {}) {
  if (hosts.has('wkwebview')) {
    stage(wt, 'WebKit', executable => {
      exec('xcrun', ['swiftc', '-parse-as-library', path.join(sources, 'WebKit.swift'), '-o', executable]);
    });
  }
  if (basic || hosts.has('electron')) {
    exec('npm', ['ci', '--ignore-scripts'], sources);
    if (hosts.has('electron')) exec(process.execPath, [path.join(sources, 'node_modules/electron/install.js')]);
  }
  if (hosts.has('tauri')) {
    const manifest = path.join(sources, 'tauri/Cargo.toml');
    const cargo = process.env.CU_COMPAT_CARGO ?? 'cargo';
    const targetDir = path.join(buildDir, 'cargo');
    exec(cargo, ['build', '--locked', '--manifest-path', manifest, '--target-dir', targetDir], path.dirname(manifest));
    stage(ta, 'Tauri', executable => exec('/bin/cp', [path.join(targetDir, 'debug/cu-compat-tauri'), executable]));
  }
}

export function checkHosts(hosts, { basic = false } = {}) {
  const missing = [...hosts].filter(host => !existsSync(executables[host]));
  if (basic && !existsSync(webAssets)) missing.push('Basic web assets');
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}. Run bench:compat -- --prepare with the same filters.`);
}

export async function launchHost(host, { url, title, width, height, profile, stderr }) {
  const args = host === 'electron' ? [path.join(sources, 'electron.cjs')] : [];
  const child = spawn(executables[host], args, {
    detached: true,
    env: { ...process.env, CU_COMPAT_URL: url, CU_COMPAT_TITLE: title,
      CU_COMPAT_WIDTH: String(width), CU_COMPAT_HEIGHT: String(height), CU_COMPAT_PROFILE: profile },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  if (stderr) child.stderr.pipe(stderr, { end: false });
  else child.stderr.resume();
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    // Ask the owned process group to stop while its leader is still live.
    // After it exits, macOS can deny a group signal even though the host is gone.
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) {
      if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
      child.kill('SIGTERM');
    }
    const timer = new AbortController();
    let stopped;
    try {
      stopped = await Promise.race([exited.then(() => true), delay(2000, false, { signal: timer.signal })]);
    } finally {
      timer.abort();
    }
    if (stopped) return;
    child.kill('SIGKILL');
    await exited;
  }
  return { pid: child.pid, stop, child };
}
