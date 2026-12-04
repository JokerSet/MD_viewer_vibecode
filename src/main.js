const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow = null;
let pendingFile = null; // файл, переданный через CLI / open-file-event

// ---------- Persisted state (last opened file, theme, size) ----------
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch {
    return {};
  }
}

function saveSettings(patch) {
  const s = Object.assign(loadSettings(), patch);
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(s, null, 2));
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
  return s;
}

// ---------- File reading ----------
function readMarkdown(filePath) {
  const MAX_SIZE = 10 * 1024 * 1024; // 10 MB guard
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error('Not a file');
  if (stat.size > MAX_SIZE) throw new Error('File is too large (>10 MB)');
  const content = fs.readFileSync(filePath, 'utf8');
  return {
    path: filePath,
    name: path.basename(filePath),
    dir: path.dirname(filePath),
    content,
    mtimeMs: stat.mtimeMs,
  };
}

function openFile(filePath) {
  if (!filePath) return;
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    const data = readMarkdown(filePath);
    saveSettings({ lastFile: filePath });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('file:opened', data);
    } else {
      pendingFile = data;
    }
  } catch (e) {
    const msg = `Не удалось открыть файл:\n${filePath}\n\n${e.message}`;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('file:error', msg);
    } else {
      dialog.showErrorBox('MD Viewer', msg);
    }
  }
}

// ---------- Window ----------
function createWindow() {
  const settings = loadSettings();
  const bounds = settings.windowBounds || { width: 1100, height: 800 };

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 500,
    minHeight: 400,
    title: 'MD Viewer',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (pendingFile) {
      mainWindow.webContents.send('file:opened', pendingFile);
      pendingFile = null;
    }
  });

  // Persist window bounds on close / resize
  const persistBounds = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      saveSettings({ windowBounds: mainWindow.getBounds() });
    }
  };
  mainWindow.on('resized', persistBounds);
  mainWindow.on('moved', persistBounds);
  mainWindow.on('close', persistBounds);

  // Links with http(s) open in the external browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  buildMenu();
}

// ---------- IPC ----------
ipcMain.handle('file:read', (_e, filePath) => {
  const data = readMarkdown(filePath);
  saveSettings({ lastFile: filePath });
  return data;
});

ipcMain.handle('file:openDialog', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Открыть Markdown-файл',
    properties: ['openFile'],
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  openFile(res.filePaths[0]);
  return res.filePaths[0];
});

ipcMain.handle('settings:get', () => loadSettings());
ipcMain.handle('settings:set', (_e, patch) => saveSettings(patch));

ipcMain.handle('recent:add', (_e, filePath) => {
  const s = loadSettings();
  let recent = Array.isArray(s.recentFiles) ? s.recentFiles : [];
  recent = recent.filter((p) => p !== filePath);
  recent.unshift(filePath);
  recent = recent.slice(0, 10);
  saveSettings({ recentFiles: recent });
  return recent;
});

ipcMain.handle('recent:get', () => {
  const s = loadSettings();
  return (Array.isArray(s.recentFiles) ? s.recentFiles : []).filter((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });
});

ipcMain.handle('shell:showInFolder', (_e, filePath) => {
  if (filePath) shell.showItemInFolder(filePath);
});

// ---------- Menu ----------
function rebuildRecentMenu() {
  const template = buildMenuTemplate();
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function buildMenuTemplate() {
  const s = loadSettings();
  const recent = (Array.isArray(s.recentFiles) ? s.recentFiles : []).filter((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });

  const recentSubmenu = recent.length
    ? recent.map((p) => ({
        label: p,
        click: () => openFile(p),
      }))
    : [{ label: '(пусто)', enabled: false }];

  return [
    {
      label: 'Файл',
      submenu: [
        {
          label: 'Открыть…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const res = await dialog.showOpenDialog(mainWindow, {
              title: 'Открыть Markdown-файл',
              properties: ['openFile'],
              filters: [
                { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] },
                { name: 'All files', extensions: ['*'] },
              ],
            });
            if (!res.canceled && res.filePaths[0]) openFile(res.filePaths[0]);
          },
        },
        { type: 'separator' },
        { label: 'Последние файлы', submenu: recentSubmenu },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Вид',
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
  ];
}

function buildMenu() {
  const menu = Menu.buildFromTemplate(buildMenuTemplate());
  Menu.setApplicationMenu(menu);
}

// Rebuild "recent" menu whenever renderer reports an opened file
ipcMain.on('file:did-open', (_e, filePath) => {
  const s = loadSettings();
  let recent = Array.isArray(s.recentFiles) ? s.recentFiles : [];
  recent = recent.filter((p) => p !== filePath);
  recent.unshift(filePath);
  saveSettings({ recentFiles: recent.slice(0, 10), lastFile: filePath });
  rebuildRecentMenu();
});

// ---------- App lifecycle ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const fileArg = argv.find((a) => /\.(md|markdown|mdown|mkd)$/i.test(a) && !a.startsWith('-'));
    if (fileArg) openFile(path.resolve(fileArg));
  });

  // macOS: opening files via Finder
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (app.isReady()) openFile(filePath);
    else pendingFile = (() => { try { return readMarkdown(filePath); } catch { return null; } })();
  });

  app.whenReady().then(() => {
    createWindow();

    // CLI argument: electron . path/to/file.md
    const fileArg = process.argv.find(
      (a, i) => i > 1 && /\.(md|markdown|mdown|mkd)$/i.test(a) && !a.startsWith('-')
    );
    if (fileArg) {
      openFile(path.resolve(fileArg));
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
