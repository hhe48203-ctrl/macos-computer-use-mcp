const { app, BrowserWindow } = require('electron');

const url = new URL(process.env.CU_COMPAT_URL);
if (url.origin !== `http://127.0.0.1:${url.port}`) throw new Error('Expected an owned loopback fixture');
app.setPath('userData', process.env.CU_COMPAT_PROFILE);
app.commandLine.appendSwitch('force-renderer-accessibility');
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    title: process.env.CU_COMPAT_TITLE, width: Number(process.env.CU_COMPAT_WIDTH),
    height: Number(process.env.CU_COMPAT_HEIGHT), useContentSize: true,
    webPreferences: { nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({
    action: 'allow', overrideBrowserWindowOptions: { show: false, width: 320, height: 220 }
  }));
  window.webContents.on('did-create-window', child => child.once('ready-to-show', () => child.showInactive()));
  await window.loadURL(url.href);
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
