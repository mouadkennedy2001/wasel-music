'use strict';

/* واصل للموسيقى - منطق الواجهة والتشغيل (محلي بالكامل) */
const api = window.wasel;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const media = $('#media');

const PALETTE = ['#3584e4', '#26a269', '#e5a50a', '#c01c28', '#9141ac', '#1c7f9e', '#d16b3c'];

const state = {
  tracks: [],
  folders: [],
  queue: [],
  current: -1,
  playing: false,
  shuffle: false,
  repeat: 'off',
  view: 'library',
  previousView: 'library',
  viewHistory: ['library'],
  historyIndex: 0,
  search: '',
  favorites: new Set(),
  volume: 0.8,
  muted: false,
  themeMode: 'system',
  accent: 'blue',
  language: 'ar',
  strings: {},
  transcodedUrls: new Map(),
  transcodeAttempts: new Set(),
  info: {}
};

/* =================== أدوات مساعدة =================== */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function tint(track) {
  const code = String(track?.id || track?.title || '0').charCodeAt(0) || 0;
  return PALETTE[code % PALETTE.length];
}

function coverHTML(track, className = 'mini-cover') {
  const color = tint(track);
  const icon = track.isVideo ? 'i-video' : 'i-music';
  const inner = track.cover
    ? `<img src="${track.cover}" alt="">`
    : `<svg><use href="#${icon}"/></svg>`;
  return `<div class="${className}" style="background:${color}22;color:${color}">${inner}</div>`;
}

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function setFill(el, percent) {
  el.style.setProperty('--fill', `${Math.max(0, Math.min(100, percent))}%`);
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}

function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* تجاهل */ }
}

function currentTrack() {
  return state.queue[state.current] || null;
}

/* =================== اللغة والترجمة =================== */
function t(key, vars = {}) {
  const template = state.strings[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function countText(count, oneKey, manyKey) {
  const key = state.language === 'en' && count !== 1 ? manyKey : oneKey;
  return t(key, { count });
}

function applyStaticTranslations() {
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  $$('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  $$('[data-i18n-alt]').forEach((el) => { el.alt = t(el.dataset.i18nAlt); });
  $$('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}

function applyLanguage(payload) {
  if (!payload) return;
  state.language = payload.language || 'ar';
  state.strings = payload.strings || {};
  document.documentElement.lang = state.language;
  document.documentElement.dir = payload.dir || (state.language === 'ar' ? 'rtl' : 'ltr');
  applyStaticTranslations();
  $$('#language-segmented button').forEach((b) => b.classList.toggle('active', b.dataset.lang === state.language));
  setDark(document.documentElement.classList.contains('dark'));
  $('#ffmpeg-badge').textContent = state.info.ffmpeg ? t('ffmpegReady') : t('ffmpegMissing');
  $('#version-info').textContent = t('versionInfo', { version: state.info.version || '1.0.0' });
  renderAll();
  updatePlayButton();
  updateRepeatButton();
  updateMuteButton();
  goView(state.view, false);
}

/* =================== المظهر =================== */
function setDark(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme-toggle use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  $('#theme-toggle').title = t(dark ? 'lightTheme' : 'darkTheme');
}

async function applyTheme(mode) {
  state.themeMode = mode;
  saveJSON('wasel:theme', mode);
  $$('#theme-segmented button').forEach((b) => b.classList.toggle('active', b.dataset.theme === mode));
  if (mode === 'dark') setDark(true);
  else if (mode === 'light') setDark(false);
  else {
    api.useSystemTheme();
    const theme = await api.themeGet();
    setDark(theme.dark);
  }
  if (mode !== 'system') api.setTheme(mode === 'dark');
}

function applyAccent(name) {
  state.accent = name;
  saveJSON('wasel:accent', name);
  document.documentElement.dataset.accent = name;
  $$('.accent-swatch').forEach((b) => b.classList.toggle('active', b.dataset.accent === name));
}

/* =================== التنقل بين العروض =================== */
function goView(view, record = true) {
  if (!view) return;
  if (view === 'video' && state.view !== 'video') state.previousView = state.view;
  else if (view !== 'video') state.previousView = view;

  state.view = view;
  $$('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${view}`));
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.view === view));

  const searchable = ['library', 'albums', 'artists', 'videos', 'favorites', 'queue'].includes(view);
  $('#searchbar').classList.toggle('hidden', !searchable);

  $('#nav-back').disabled = state.historyIndex <= 0;
  $('#nav-forward').disabled = state.historyIndex >= state.viewHistory.length - 1;

  if (record && view !== 'video') {
    if (state.viewHistory[state.historyIndex] !== view) {
      state.viewHistory = state.viewHistory.slice(0, state.historyIndex + 1);
      state.viewHistory.push(view);
      state.historyIndex = state.viewHistory.length - 1;
    }
  }
  $('#window-title').textContent = view === 'video'
    ? (currentTrack()?.title || t('videos'))
    : ($(`.nav-item[data-view="${view}"]`)?.innerText || t('appName'));
}

function navigate(delta) {
  const next = state.historyIndex + delta;
  if (next < 0 || next >= state.viewHistory.length) return;
  state.historyIndex = next;
  goView(state.viewHistory[next], false);
}

/* =================== تصفية المكتبة =================== */
function visibleTracks() {
  const q = state.search.trim().toLowerCase();
  if (!q) return state.tracks;
  return state.tracks.filter((t) =>
    [t.title, t.artist, t.album].some((v) => String(v || '').toLowerCase().includes(q))
  );
}

function groupTracks(tracks, keyFn) {
  const groups = new Map();
  for (const track of tracks) {
    const key = keyFn(track) || t('unknownArtist');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(track);
  }
  return Array.from(groups.entries());
}

/* =================== العرض =================== */
function renderTrackList(container, tracks, emptyText = t('noTracksHere')) {
  if (!tracks.length) {
    container.innerHTML = `<div class="inline-empty">${esc(emptyText)}</div>`;
    return;
  }

  container.innerHTML = '';
  const playingId = state.playing ? currentTrack()?.id : null;

  tracks.forEach((track, index) => {
    const row = document.createElement('div');
    row.className = `track-row${playingId && playingId === track.id ? ' playing' : ''}`;
    row.dataset.id = track.id;
    row.tabIndex = 0;
    row.innerHTML = `
      <div class="num">${playingId === track.id ? '<svg style="width:14px;height:14px"><use href="#i-volume"/></svg>' : index + 1}</div>
      <div class="title-cell">
        ${coverHTML(track)}
        <span class="title-text">${esc(track.title)}</span>
      </div>
      <div class="cell artist-cell">${esc(track.artist)}</div>
      <div class="cell album-cell">${esc(track.album)}</div>
      <div class="time">${formatTime(track.duration)}</div>
      <button class="icon-btn tiny row-more" title="${esc(t('options'))}"><svg><use href="#i-more"/></svg></button>
    `;

    row.addEventListener('dblclick', () => playFromList(tracks, index));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') playFromList(tracks, index);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showTrackMenu(e.clientX, e.clientY, track, tracks);
    });
    row.querySelector('.row-more').addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      showTrackMenu(rect.left, rect.bottom, track, tracks);
    });
    container.appendChild(row);
  });
}

function renderCards(container, groups, iconName, subtitleFn) {
  if (!groups.length) {
    container.innerHTML = `<div class="inline-empty">${esc(t('noItems'))}</div>`;
    return;
  }
  container.innerHTML = '';
  for (const [name, tracks] of groups) {
    const first = tracks[0];
    const cover = tracks.find((t) => t.cover) || first;
    const card = document.createElement('button');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-art">
        ${coverHTML(cover, 'card-art-inner')}
        <span class="play-badge"><svg><use href="#i-play"/></svg></span>
      </div>
      <div class="card-title">${esc(name)}</div>
      <div class="card-sub">${esc(subtitleFn(tracks))}</div>
    `;
    card.addEventListener('click', () => playFromList(tracks, 0));
    container.appendChild(card);
  }
}

function renderFolders() {
  const list = $('#folder-list');
  list.innerHTML = '';
  if (!state.folders.length) {
    list.innerHTML = `<div class="folder-item" style="opacity:.6"><svg><use href="#i-info"/></svg><span>${esc(t('noFoldersYet'))}</span></div>`;
    return;
  }
  for (const folder of state.folders) {
    const item = document.createElement('div');
    item.className = 'folder-item';
    item.title = folder;
    const name = folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
    item.innerHTML = `<svg><use href="#i-folder"/></svg><span>${esc(name)}</span>
      <button class="icon-btn tiny remove" title="${esc(t('removeFolder'))}"><svg><use href="#i-close"/></svg></button>`;
    item.addEventListener('click', (e) => {
      if (e.target.closest('.remove')) return;
      const tracks = state.tracks.filter((t) => t.path.startsWith(folder.endsWith('\\') || folder.endsWith('/') ? folder : folder + '\\') || t.path.startsWith(folder + '/'));
      if (tracks.length) playFromList(tracks, 0);
      else toast(t('noMusicInFolder'));
    });
    item.querySelector('.remove').addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.libraryRemoveFolder(folder);
      state.folders = state.folders.filter((f) => f !== folder);
      state.tracks = state.tracks.filter((t) => !t.path.startsWith(folder + '\\') && !t.path.startsWith(folder + '/'));
      renderAll();
      toast(t('folderRemoved'));
    });
    list.appendChild(item);
  }
}

function renderAll() {
  const tracks = visibleTracks();
  const hasLibrary = state.tracks.length > 0;

  $('#empty-state').classList.toggle('hidden', hasLibrary);
  $('#library-content').classList.toggle('hidden', !hasLibrary);
  renderTrackList($('#track-list'), tracks, state.search ? t('noSearchResults') : t('emptyLibrary'));
  renderTrackList($('#favorite-list'), tracks.filter((t) => state.favorites.has(t.id)), t('noFavorites'));
  renderTrackList($('#queue-list'), state.queue, t('emptyQueue'));

  renderCards($('#album-grid'), groupTracks(tracks, (t) => t.album), 'i-album', (list) => countText(list.length, 'tracksCount', 'tracksCountPlural'));
  renderCards($('#artist-grid'), groupTracks(tracks, (t) => t.artist), 'i-artist', (list) => countText(list.length, 'tracksCount', 'tracksCountPlural'));

  const videos = tracks.filter((t) => t.isVideo);
  renderCards($('#video-grid'), videos.map((t) => [t.title, [t]]), 'i-video', (list) => list[0].artist || t('video'));
  renderFolders();

  $('#sidebar-info').textContent = t('librarySummary', {
    tracks: countText(state.tracks.length, 'tracksCount', 'tracksCountPlural'),
    folders: countText(state.folders.length, 'foldersCount', 'foldersCountPlural')
  });
  updateNowPlaying();
  markPlayingRows();
}

/* =================== التشغيل =================== */
async function playFromList(list, index) {
  if (!list || !list.length) return;
  state.queue = [...list];
  await loadTrack(index, true);
}

async function loadTrack(index, autoplay = true) {
  if (index < 0 || index >= state.queue.length) return;
  state.current = index;
  const track = state.queue[index];

  const url = state.transcodedUrls.get(track.id) || await api.fileUrl(track.path);
  media.src = url;
  media.load();

  if (track.isVideo) {
    media.controls = true;
    goView('video');
  } else {
    media.controls = false;
    if (state.view === 'video') goView(state.previousView || 'library');
  }

  updateNowPlaying();
  renderTrackList($('#queue-list'), state.queue, t('emptyQueue'));
  markPlayingRows();

  if (autoplay) {
    try {
      await media.play();
      state.playing = true;
    } catch {
      state.playing = false;
      toast(t('startHint'));
    }
  }
  updatePlayButton();
}

function updatePlayButton() {
  $('#play-btn use').setAttribute('href', state.playing ? '#i-pause' : '#i-play');
  const label = t(state.playing ? 'pause' : 'play');
  $('#play-btn').title = label;
  $('#play-btn').setAttribute('aria-label', label);
}

function updateNowPlaying() {
  const track = currentTrack();
  $('#playing-title').textContent = track?.title || t('playingNothing');
  $('#playing-artist').textContent = track ? `${track.artist}${track.album && track.album !== t('unknownAlbum') ? ' • ' + track.album : ''}` : '—';

  const cover = $('#playing-cover');
  if (track?.cover) cover.innerHTML = `<img src="${track.cover}" alt="">`;
  else cover.innerHTML = `<svg><use href="#${track?.isVideo ? 'i-video' : 'i-music'}"/></svg>`;

  const favBtn = $('#favorite-btn');
  const isFav = track && state.favorites.has(track.id);
  favBtn.classList.toggle('fav-on', Boolean(isFav));
  favBtn.querySelector('use').setAttribute('href', '#i-heart');
  favBtn.title = t(isFav ? 'removeFromFavorites' : 'addToFavorites');
  favBtn.setAttribute('aria-label', favBtn.title);

  document.title = track && state.playing ? `${track.title} — ${t('appName')}` : t('appName');
  $('#current-time').textContent = '0:00';
  $('#total-time').textContent = formatTime(track?.duration || 0);
  setFill($('#seek'), 0);
}

function markPlayingRows() {
  const id = state.playing ? currentTrack()?.id : null;
  $$('.track-row').forEach((row) => row.classList.toggle('playing', Boolean(id) && row.dataset.id === id));
}

async function togglePlay() {
  if (!state.queue.length) {
    if (state.tracks.length) await playFromList(visibleTracks(), 0);
    else toast(t('addFilesHint'));
    return;
  }
  if (media.paused) {
    try {
      await media.play();
      state.playing = true;
    } catch { toast(t('playFailed')); }
  } else {
    media.pause();
    state.playing = false;
  }
  updatePlayButton();
  markPlayingRows();
}

function randomIndex() {
  if (state.queue.length < 2) return state.current;
  let next;
  do { next = Math.floor(Math.random() * state.queue.length); } while (next === state.current);
  return next;
}

function nextTrack(manual = false) {
  if (!state.queue.length) return;
  if (!manual && state.repeat === 'one') {
    media.currentTime = 0;
    media.play().catch(() => {});
    return;
  }
  if (state.shuffle) { loadTrack(randomIndex(), true); return; }
  if (state.current < state.queue.length - 1) { loadTrack(state.current + 1, true); return; }
  if (state.repeat === 'all') { loadTrack(0, true); return; }
  media.pause();
  state.playing = false;
  media.currentTime = 0;
  updatePlayButton();
  markPlayingRows();
}

function prevTrack() {
  if (!state.queue.length) return;
  if (media.currentTime > 3) { media.currentTime = 0; return; }
  if (state.shuffle) { loadTrack(randomIndex(), true); return; }
  if (state.current > 0) { loadTrack(state.current - 1, true); return; }
  if (state.repeat === 'all') { loadTrack(state.queue.length - 1, true); return; }
  media.currentTime = 0;
}

function updateRepeatButton() {
  const btn = $('#repeat-btn');
  btn.classList.toggle('active', state.repeat !== 'off');
  btn.querySelector('use').setAttribute('href', state.repeat === 'one' ? '#i-repeat-one' : '#i-repeat');
  btn.title = t({ off: 'repeatOff', all: 'repeatAll', one: 'repeatOne' }[state.repeat]);
  btn.setAttribute('aria-label', btn.title);
}

function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
  saveJSON('wasel:repeat', state.repeat);
  updateRepeatButton();
  toast($('#repeat-btn').title);
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  saveJSON('wasel:shuffle', state.shuffle);
  $('#shuffle-btn').classList.toggle('active', state.shuffle);
  toast(t(state.shuffle ? 'shuffleOn' : 'shuffleOff'));
}

function toggleMute() {
  state.muted = !state.muted;
  media.muted = state.muted;
  updateMuteButton();
  updateVolumeFill();
}

function updateMuteButton() {
  $('#mute-btn use').setAttribute('href', state.muted ? '#i-muted' : '#i-volume');
  $('#mute-btn').title = t(state.muted ? 'unmute' : 'mute');
  $('#mute-btn').setAttribute('aria-label', $('#mute-btn').title);
}

function updateVolumeFill() {
  const input = $('#volume');
  setFill(input, state.muted ? 0 : Number(input.value));
}

/* =================== المفضلة =================== */
function toggleFavorite(track) {
  if (!track) return;
  if (state.favorites.has(track.id)) state.favorites.delete(track.id);
  else state.favorites.add(track.id);
  saveJSON('wasel:favorites', [...state.favorites]);
  renderAll();
  toast(t(state.favorites.has(track.id) ? 'favoriteAdded' : 'favoriteRemoved'));
}

/* =================== القائمة السياقية =================== */
function closeMenu() {
  $('#menu').classList.add('hidden');
}

function showMenu(x, y, items) {
  const menu = $('#menu');
  menu.innerHTML = '';
  for (const item of items) {
    if (item.separator) { menu.appendChild(document.createElement('hr')); continue; }
    const button = document.createElement('button');
    button.innerHTML = `<svg><use href="#${item.icon}"/></svg><span>${esc(item.label)}</span>`;
    button.addEventListener('click', () => { closeMenu(); item.action(); });
    menu.appendChild(button);
  }
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 10)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 10)}px`;
}

function showTrackMenu(x, y, track, list) {
  showMenu(x, y, [
    { label: t('playNow'), icon: 'i-play', action: () => playFromList(list, list.indexOf(track)) },
    { label: t('playNext'), icon: 'i-next', action: () => {
      if (!state.queue.some((t) => t.id === track.id)) state.queue.push(track);
      else {
        const from = state.queue.findIndex((t) => t.id === track.id);
        const [item] = state.queue.splice(from, 1);
        state.queue.splice(state.current + 1, 0, item);
      }
      renderTrackList($('#queue-list'), state.queue, t('emptyQueue'));
      toast(t('willPlayNext'));
    } },
    { label: t(state.favorites.has(track.id) ? 'removeFromFavorites' : 'addToFavorites'), icon: 'i-heart', action: () => toggleFavorite(track) },
    { separator: true },
    { label: t('showInFolder'), icon: 'i-folder', action: () => api.reveal(track.path) },
    { label: t('removeFromLibrary'), icon: 'i-trash', action: async () => {
      await api.libraryRemoveTracks([track.path]);
      state.tracks = state.tracks.filter((t) => t.path !== track.path);
      state.queue = state.queue.filter((t) => t.path !== track.path);
      if (currentTrack()?.path === track.path) { media.pause(); state.current = -1; state.playing = false; }
      renderAll();
      toast(t('trackRemoved'));
    } }
  ]);
}

/* =================== إضافة الملفات =================== */
async function addFolders() {
  const folders = await api.openFolders();
  if (!folders.length) return;
  toast(t('scanning'));
  const data = await api.libraryScan(folders);
  adoptLibrary(data);
  toast(data.added ? t('addedCount', { count: data.added }) : t('noNewTracks'));
}

async function addFiles(paths) {
  if (!paths || !paths.length) return;
  const files = paths.filter(Boolean);
  toast(t('adding'));
  const data = await api.libraryAddFiles(files);
  adoptLibrary(data);
  toast(data.added ? t('addedCount', { count: data.added }) : t('noNewFiles'));
}

async function openFileDialog() {
  const paths = await api.openFiles();
  await addFiles(paths);
}

function adoptLibrary(data) {
  if (Array.isArray(data.tracks)) state.tracks = data.tracks;
  if (Array.isArray(data.folders)) state.folders = data.folders;
  renderAll();
}

/* =================== الأحداث =================== */
function bindEvents() {
  $('#win-min').addEventListener('click', () => api.minimize());
  $('#win-max').addEventListener('click', () => api.toggleMaximize());
  $('#win-close').addEventListener('click', () => api.close());

  api.onWindowState((value) => {
    $('#win-max use').setAttribute('href', value === 'maximized' ? '#i-restore' : '#i-maximize');
  });

  $$('.nav-item').forEach((item) => item.addEventListener('click', () => goView(item.dataset.view)));
  $('#nav-back').addEventListener('click', () => navigate(-1));
  $('#nav-forward').addEventListener('click', () => navigate(1));
  $('#video-back').addEventListener('click', () => goView(state.previousView || 'library'));

  $('#add-folder').addEventListener('click', addFolders);
  $('#empty-add-folder').addEventListener('click', addFolders);
  $('#quick-add').addEventListener('click', openFileDialog);
  $('#empty-add-files').addEventListener('click', openFileDialog);

  $('#refresh-lib').addEventListener('click', async () => {
    const data = await api.libraryRefresh();
    adoptLibrary(data);
    toast(t('libraryUpdated'));
  });

  $('#shuffle-all').addEventListener('click', async () => {
    const tracks = visibleTracks();
    if (!tracks.length) return toast(t('emptyLibrary'));
    state.queue = [...tracks].sort(() => Math.random() - 0.5);
    state.shuffle = true;
    $('#shuffle-btn').classList.add('active');
    saveJSON('wasel:shuffle', true);
    await loadTrack(0, true);
  });

  // البحث
  $('#search-toggle').addEventListener('click', () => {
    const bar = $('#searchbar');
    bar.classList.toggle('hidden');
    if (!bar.classList.contains('hidden')) $('#search-input').focus();
  });
  $('#search-input').addEventListener('input', (e) => {
    state.search = e.target.value;
    if (state.search && state.view !== 'library' && state.view !== 'videos') goView('library');
    renderAll();
  });
  $('#search-clear').addEventListener('click', () => {
    $('#search-input').value = '';
    state.search = '';
    renderAll();
    $('#search-input').focus();
  });

  // المظهر
  $('#theme-toggle').addEventListener('click', () => {
    const dark = !document.documentElement.classList.contains('dark');
    applyTheme(dark ? 'dark' : 'light');
  });
  $$('#theme-segmented button').forEach((button) => {
    button.addEventListener('click', () => applyTheme(button.dataset.theme));
  });
  api.onThemeUpdated(({ dark }) => {
    if (state.themeMode === 'system') setDark(dark);
  });
  $$('.accent-swatch').forEach((button) => {
    button.addEventListener('click', () => applyAccent(button.dataset.accent));
  });
  $$('#language-segmented button').forEach((button) => {
    button.addEventListener('click', async () => {
      try { applyLanguage(await api.i18nSet(button.dataset.lang)); } catch { /* تجاهل */ }
    });
  });
  api.onI18nChanged((payload) => applyLanguage(payload));
  api.onOpenPaths((paths) => { if (paths?.length) addFiles(paths); });

  // التشغيل
  $('#play-btn').addEventListener('click', togglePlay);
  $('#next-btn').addEventListener('click', () => nextTrack(true));
  $('#prev-btn').addEventListener('click', prevTrack);
  $('#shuffle-btn').addEventListener('click', toggleShuffle);
  $('#repeat-btn').addEventListener('click', cycleRepeat);
  $('#mute-btn').addEventListener('click', toggleMute);
  $('#favorite-btn').addEventListener('click', () => toggleFavorite(currentTrack()));
  $('#queue-toggle').addEventListener('click', () => goView('queue'));
  $('#clear-queue').addEventListener('click', () => {
    state.queue = [];
    state.current = -1;
    media.pause();
    media.removeAttribute('src');
    media.load();
    state.playing = false;
    updatePlayButton();
    renderAll();
    toast(t('queueCleared'));
  });

  $('#seek').addEventListener('input', (e) => {
    const duration = media.duration || currentTrack()?.duration || 0;
    if (duration) media.currentTime = (Number(e.target.value) / 1000) * duration;
    setFill(e.target, Number(e.target.value) / 10);
  });

  $('#volume').addEventListener('input', (e) => {
    state.volume = Number(e.target.value) / 100;
    media.volume = state.volume;
    state.muted = false;
    media.muted = false;
    updateMuteButton();
    saveJSON('wasel:volume', state.volume);
    updateVolumeFill();
  });

  $('#fullscreen-btn').addEventListener('click', () => {
    if (state.view === 'video' && $('#video-stage').requestFullscreen) {
      $('#video-stage').requestFullscreen().catch(() => {});
    } else api.toggleMaximize();
  });

  $('#clear-library').addEventListener('click', async () => {
    if (!window.confirm(t('confirmClearLibrary'))) return;
    await api.libraryClear();
    state.tracks = [];
    state.folders = [];
    state.queue = [];
    state.current = -1;
    state.transcodedUrls.clear();
    state.transcodeAttempts.clear();
    media.pause();
    media.removeAttribute('src');
    media.load();
    state.playing = false;
    updatePlayButton();
    renderAll();
    toast(t('libraryEmptied'));
  });

  $('#about-btn').addEventListener('click', () => {
    const i = state.info;
    toast(t('aboutToast', { version: i.version || '', electron: i.electron || '', chromium: i.chromium || '' }));
  });

  // أحداث الوسائط
  media.addEventListener('play', () => { state.playing = true; updatePlayButton(); markPlayingRows(); });
  media.addEventListener('pause', () => { state.playing = false; updatePlayButton(); markPlayingRows(); });
  media.addEventListener('ended', () => nextTrack(false));
  media.addEventListener('loadedmetadata', () => {
    const track = currentTrack();
    $('#total-time').textContent = formatTime(media.duration || track?.duration || 0);
  });
  media.addEventListener('timeupdate', () => {
    const duration = media.duration || currentTrack()?.duration || 0;
    $('#current-time').textContent = formatTime(media.currentTime);
    const percent = duration ? (media.currentTime / duration) * 100 : 0;
    const seek = $('#seek');
    seek.value = Math.round(percent * 10);
    setFill(seek, percent);
  });
  media.addEventListener('error', handleMediaError);

  // مفاتيح الوسائط والاختصارات
  api.onMediaKey((action) => {
    if (action === 'playpause') togglePlay();
    if (action === 'next') nextTrack(true);
    if (action === 'prev') prevTrack();
    if (action === 'stop') { media.pause(); state.playing = false; updatePlayButton(); }
  });

  document.addEventListener('keydown', (e) => {
    const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (e.key === 'Escape') { closeMenu(); if (state.view === 'video') goView(state.previousView || 'library'); return; }
    if (typing) {
      if (e.key === 'Enter' && document.activeElement.id === 'search-input') renderAll();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); openFileDialog(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      $('#searchbar').classList.remove('hidden');
      $('#search-input').focus();
      return;
    }
    switch (e.key) {
      case ' ': e.preventDefault(); togglePlay(); break;
      case 'ArrowRight': media.currentTime = Math.min((media.duration || 0), media.currentTime + 5); break;
      case 'ArrowLeft': media.currentTime = Math.max(0, media.currentTime - 5); break;
      case 'ArrowUp': $('#volume').value = Math.min(100, Number($('#volume').value) + 5); $('#volume').dispatchEvent(new Event('input')); break;
      case 'ArrowDown': $('#volume').value = Math.max(0, Number($('#volume').value) - 5); $('#volume').dispatchEvent(new Event('input')); break;
      case 'm': toggleMute(); break;
      case 's': toggleShuffle(); break;
      case 'r': cycleRepeat(); break;
      case 'n': nextTrack(true); break;
      case 'p': prevTrack(); break;
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#menu') && !e.target.closest('.row-more')) closeMenu();
  });

  // السحب والإفلات
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    $('#drag-overlay').classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('#drag-overlay').classList.add('hidden');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drag-overlay').classList.add('hidden');
    const paths = Array.from(e.dataTransfer.files).map((file) => api.getPathForFile(file)).filter(Boolean);
    await addFiles(paths);
  });
}

async function handleMediaError() {
  const track = currentTrack();
  if (!track) return;
  if (state.transcodeAttempts.has(track.id)) {
    toast(t('fileFailed'));
    return;
  }
  state.transcodeAttempts.add(track.id);
  toast(t('transcoding'));
  try {
    const result = await api.transcode(track.path, track.isVideo);
    const url = await api.fileUrl(result.path);
    state.transcodedUrls.set(track.id, url);
    media.src = url;
    media.load();
    media.play().then(() => {
      state.playing = true;
      updatePlayButton();
      markPlayingRows();
    }).catch(() => {});
    toast(t(result.cached ? 'alreadyConverted' : 'converted'));
  } catch (error) {
    toast(t(error?.code === 'NO_FFMPEG' ? 'noFfmpeg' : 'transcodeFailed'));
  }
}

/* =================== التهيئة =================== */
async function init() {
  state.volume = loadJSON('wasel:volume', 0.8);
  state.shuffle = loadJSON('wasel:shuffle', false);
  state.repeat = loadJSON('wasel:repeat', 'off');
  state.favorites = new Set(loadJSON('wasel:favorites', []));

  media.volume = state.volume;
  $('#volume').value = Math.round(state.volume * 100);
  updateVolumeFill();
  $('#shuffle-btn').classList.toggle('active', state.shuffle);
  $('#repeat-btn').classList.toggle('active', state.repeat !== 'off');
  $('#repeat-btn use').setAttribute('href', state.repeat === 'one' ? '#i-repeat-one' : '#i-repeat');

  try { state.info = await api.appInfo(); } catch { state.info = {}; }
  try { applyLanguage(await api.i18nGet()); } catch { /* اللغة الافتراضية */ }

  applyAccent(loadJSON('wasel:accent', 'blue'));
  updateMuteButton();
  await applyTheme(loadJSON('wasel:theme', 'system'));
  bindEvents();

  try {
    const data = await api.libraryGet();
    adoptLibrary(data);
  } catch {
    renderAll();
  }

  goView('library', false);
  updatePlayButton();

  try {
    const startup = await api.consumeStartupFiles();
    if (startup?.length) await addFiles(startup);
  } catch { /* تجاهل */ }
}

init();
