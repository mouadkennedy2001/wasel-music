'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel, callback) => {
  const listener = (_, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('wasel', {
  // نافذة
  minimize: () => call('window:minimize'),
  toggleMaximize: () => call('window:toggle-maximize'),
  close: () => call('window:close'),
  onWindowState: (cb) => listen('window:state', cb),

  // ملفات ومجلدات
  openFiles: () => call('dialog:open-files'),
  openFolders: () => call('dialog:open-folders'),
  getPathForFile: (file) => (webUtils ? webUtils.getPathForFile(file) : file.path || ''),
  fileUrl: (filePath) => call('file:url', filePath),
  fileExists: (filePath) => call('file:exists', filePath),
  reveal: (filePath) => call('file:reveal', filePath),
  transcode: (filePath, isVideo) => call('media:transcode', filePath, isVideo),

  // المكتبة
  libraryGet: () => call('library:get'),
  libraryScan: (folders) => call('library:scan', folders),
  libraryAddFiles: (paths) => call('library:add-files', paths),
  libraryRefresh: () => call('library:refresh'),
  libraryRemoveFolder: (folder) => call('library:remove-folder', folder),
  libraryRemoveTracks: (paths) => call('library:remove-tracks', paths),
  libraryClear: () => call('library:clear'),
  librarySave: (data) => call('library:save', data),

  // المظهر
  themeGet: () => call('theme:get'),
  setTheme: (dark) => ipcRenderer.send('theme:set', dark),
  useSystemTheme: () => ipcRenderer.send('theme:system'),
  onThemeUpdated: (cb) => listen('theme:updated', cb),

  // متفرقات
  appInfo: () => call('app:info'),
  onMediaKey: (cb) => listen('media-key', cb),

  // اللغة
  i18nGet: () => call('i18n:get'),
  i18nSet: (language) => call('i18n:set', language),
  onI18nChanged: (cb) => listen('i18n:changed', cb),

  // فتح ملفات من سطر الأوامر أو "فتح باستخدام"
  consumeStartupFiles: () => call('app:consume-startup-files'),
  onOpenPaths: (cb) => listen('open-paths', cb)
});
