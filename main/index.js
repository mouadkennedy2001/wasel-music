'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, nativeTheme, Menu, shell, protocol } = require('electron');

const store = require('./store');
const i18n = require('./i18n');
const { scanFolders, refreshMetadata, addPaths, isMediaFile } = require('./library');
const transcoder = require('./transcoder');

const DEV = process.argv.includes('--dev');
let mainWindow = null;
let startupPaths = [];

function mediaFilters() {
  return [
    { name: i18n.t('filterAll'), extensions: ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wma', 'aiff', 'ape', 'mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ogv'] },
    { name: i18n.t('filterAudio'), extensions: ['mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'wma', 'aiff', 'ape'] },
    { name: i18n.t('filterVideo'), extensions: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ogv'] }
  ];
}

function applyAppMeta() {
  const name = i18n.t('appName');
  app.setName(name);
  app.setAboutPanelOptions({
    applicationName: name,
    applicationVersion: app.getVersion(),
    iconPath: path.join(__dirname, '..', 'assets', 'icon.png'),
    copyright: i18n.t('copyright')
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 860,
    minHeight: 560,
    frame: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#f6f5f4',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  mainWindow.on('maximize', () => mainWindow.webContents.send('window:state', 'maximized'));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('window:state', 'normal'));

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function registerIpc() {
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());

  ipcMain.handle('dialog:open-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: i18n.t('chooseFilesTitle'),
      properties: ['openFile', 'multiSelections'],
      filters: mediaFilters()
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('dialog:open-folders', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: i18n.t('chooseFolderTitle'),
      properties: ['openDirectory', 'multiSelections']
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('library:get', async () => store.read());

  ipcMain.handle('library:scan', async (_, folders) => {
    const current = await store.read();
    const unique = [...new Set([...(current.folders || []), ...folders])];
    const newTracks = await scanFolders(unique, current.tracks || []);
    const data = await store.write({
      folders: unique,
      tracks: [...(current.tracks || []), ...newTracks]
    });
    return { folders: data.folders, tracks: data.tracks, added: newTracks.length };
  });

  ipcMain.handle('library:add-files', async (_, paths) => {
    const current = await store.read();
    const result = await addPaths(paths, current.tracks || []);
    const data = await store.write({
      folders: [...new Set([...(current.folders || []), ...result.folders])],
      tracks: [...(current.tracks || []), ...result.tracks]
    });
    return { folders: data.folders, tracks: data.tracks, added: result.tracks.length };
  });

  ipcMain.handle('library:refresh', async () => {
    const current = await store.read();
    const tracks = await refreshMetadata((current.tracks || []).map((t) => t.path));
    return store.write({ tracks });
  });

  ipcMain.handle('library:remove-folder', async (_, folder) => {
    const current = await store.read();
    const folders = (current.folders || []).filter((f) => f !== folder);
    const prefix = folder.endsWith(path.sep) ? folder : folder + path.sep;
    const tracks = (current.tracks || []).filter((t) => !t.path.startsWith(prefix));
    return store.write({ folders, tracks });
  });

  ipcMain.handle('library:remove-tracks', async (_, paths) => {
    const current = await store.read();
    const remove = new Set(paths);
    return store.write({
      tracks: (current.tracks || []).filter((t) => !remove.has(t.path))
    });
  });

  ipcMain.handle('library:clear', async () => {
    const data = await store.write({ folders: [], tracks: [] });
    await transcoder.clearCache();
    return data;
  });

  ipcMain.handle('library:save', async (_, data) => store.write(data));

  ipcMain.handle('file:url', async (_, filePath) => {
    const clean = filePath.replace(/\\/g, '/');
    return `waselfile:///${clean.split('/').map((part) => encodeURIComponent(part)).join('/')}`;
  });

  ipcMain.handle('file:exists', async (_, filePath) => fs.existsSync(filePath));

  ipcMain.handle('file:reveal', async (_, filePath) => shell.showItemInFolder(filePath));

  ipcMain.handle('media:transcode', async (_, filePath, isVideo) => transcoder.transcode(filePath, isVideo));

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    ffmpeg: transcoder.hasFfmpeg(),
    platform: process.platform,
    electron: process.versions.electron,
    chromium: process.versions.chrome
  }));

  ipcMain.handle('app:consume-startup-files', () => {
    const files = startupPaths;
    startupPaths = [];
    return files;
  });

  ipcMain.handle('i18n:get', () => i18n.get());

  ipcMain.handle('i18n:set', async (_, language) => {
    const applied = await i18n.set(language);
    applyAppMeta();
    const payload = i18n.get();
    BrowserWindow.getAllWindows().forEach((win) => win.webContents.send('i18n:changed', payload));
    return payload;
  });

  ipcMain.handle('theme:get', () => ({
    dark: nativeTheme.shouldUseDarkColors,
    source: nativeTheme.themeSource
  }));

  ipcMain.on('theme:set', (_, shouldUseDark) => {
    nativeTheme.themeSource = shouldUseDark ? 'dark' : 'light';
  });

  ipcMain.on('theme:system', () => { nativeTheme.themeSource = 'system'; });

  nativeTheme.on('updated', () => {
    mainWindow?.webContents.send('theme:updated', {
      dark: nativeTheme.shouldUseDarkColors,
      source: nativeTheme.themeSource
    });
  });
}

function registerShortcuts() {
  const send = (action) => mainWindow?.webContents.send('media-key', action);
  const bindings = [
    ['MediaPlayPause', 'playpause'],
    ['MediaNextTrack', 'next'],
    ['MediaPrevTrack', 'prev'],
    ['MediaStop', 'stop']
  ];
  for (const [key, action] of bindings) {
    try { globalShortcut.register(key, () => send(action)); } catch { /* غير مدعوم على المنصة */ }
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_, argv) => {
    const files = argv.slice(1).filter((arg) => fs.existsSync(arg) && isMediaFile(arg));
    if (files.length) mainWindow?.webContents.send('open-paths', files);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (isMediaFile(filePath)) {
      if (mainWindow) mainWindow.webContents.send('open-paths', [filePath]);
      else startupPaths.push(filePath);
    }
  });

  startupPaths = process.argv.slice(1).filter((arg) => fs.existsSync(arg) && isMediaFile(arg));

  app.whenReady().then(async () => {
    await i18n.init();
    applyAppMeta();

    protocol.registerFileProtocol('waselfile', (request, callback) => {
      let target = decodeURIComponent(new URL(request.url).pathname);
      if (process.platform === 'win32') target = target.replace(/^\/([A-Za-z]:)/, '$1');
      else target = target.replace(/^\/+/, '/');
      callback({ path: target });
    });

    Menu.setApplicationMenu(null);
    createWindow();
    registerIpc();
    registerShortcuts();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
}
