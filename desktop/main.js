// Robot Code Builder as a desktop app (Electron).
//
// The window shows desktop/app/index.html, which `node tools/build.js --desktop` makes from src/.
// That page needs no internet: the fonts and JSZip are built into it, and its Content Security
// Policy stops it from loading anything from the network. The robot you edit stays on this computer.
//
// `--smoke-test` opens the app without showing it, checks that it works, prints the result and
// exits with code 0 (works) or 1 (broken). The GitHub Actions build runs it before publishing.
'use strict';

const { app, BrowserWindow, Menu, nativeTheme, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const SITE = 'https://knnightterrror.github.io/robot-code-builder/';
const REPO = 'https://github.com/KnnightTerrror/robot-code-builder';

const smokeTest = process.argv.includes('--smoke-test');
const smokeOut = (process.argv.find((a) => a.startsWith('--smoke-out=')) || '').slice('--smoke-out='.length);

let win = null;

/** Web links open in the computer's normal browser, never inside the app. */
function openOutside(url) {
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Robot Code Builder',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1217' : '#e7ebef',
    icon: path.join(__dirname, 'app', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, oldStyleUrl) => {
    // Newer Electron puts the address on the event; older versions passed it second.
    const url = event.url || oldStyleUrl;
    if (url !== win.webContents.getURL()) {
      event.preventDefault();
      openOutside(url);
    }
  });
  win.once('ready-to-show', () => {
    if (!smokeTest) win.show();
  });
  win.on('closed', () => {
    win = null;
  });
  if (smokeTest) runSmokeTest(win);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Robot Code Builder website', click: () => shell.openExternal(SITE) },
        { label: 'Get the newest version', click: () => shell.openExternal(`${REPO}/releases/latest`) },
        { label: 'Report a problem', click: () => shell.openExternal(`${REPO}/issues`) },
        { type: 'separator' },
        { label: `Version ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Opens the page hidden, checks the generator, simulator, fonts and zip downloads, then exits. */
function runSmokeTest(w) {
  const errors = [];
  let done = false;
  const finish = (ok, result) => {
    if (done) return;
    done = true;
    const text = JSON.stringify(Object.assign({ ok }, result, { consoleErrors: errors }), null, 2);
    if (smokeOut) fs.writeFileSync(smokeOut, text);
    console.log(text);
    app.exit(ok ? 0 : 1);
  };
  w.webContents.on('console-message', (...args) => {
    // Newer Electron passes one event object; older versions passed (event, level, message).
    const e = args[0] || {};
    const level = e.level !== undefined ? e.level : args[1];
    const message = e.message !== undefined ? e.message : args[2];
    if (level === 'error' || level === 3) errors.push(String(message));
  });
  w.webContents.once('did-fail-load', (_event, code, description) => finish(false, { error: `The page did not load: ${code} ${description}` }));
  w.webContents.once('did-finish-load', async () => {
    try {
      const result = await w.webContents.executeJavaScript(`(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        // Each font must come from inside the page: load() finds no face when one is missing,
        // and fails when the page's security policy blocks it.
        const fonts = {};
        for (const font of ['600 16px "Barlow Condensed"', '400 16px Barlow', '400 16px "JetBrains Mono"']) {
          fonts[font] = await document.fonts.load(font).then((faces) => faces.length > 0, () => false);
        }
        const zip = new JSZip();
        zip.file('check.txt', 'ok');
        const bytes = await zip.generateAsync({ type: 'uint8array' });
        return {
          title: document.title,
          generator: !!window.RobotGen,
          simulator: !!window.RobotSim,
          status: (document.getElementById('status') || {}).textContent || null,
          files: document.querySelectorAll('#tabs [role="tab"], #tabs button').length,
          zipBytes: bytes.length,
          fonts,
        };
      })()`);
      const ok = result.generator && result.simulator && /^No problems/.test(result.status || '') && result.files >= 5
        && result.zipBytes > 0 && Object.values(result.fonts).every(Boolean) && errors.length === 0;
      finish(ok, result);
    } catch (err) {
      finish(false, { error: String((err && err.stack) || err) });
    }
  });
  setTimeout(() => finish(false, { error: 'The check took longer than 60 seconds.' }), 60000);
}

if (!smokeTest && !app.requestSingleInstanceLock()) {
  // The app is already open: bring that window forward instead of opening a second copy.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || smokeTest) app.quit();
  });
}
