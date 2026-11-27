'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const AUDIO_EXT = new Set([
  '.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.flac',
  '.wma', '.aiff', '.aif', '.ape', '.alac', '.mp2', '.mka', '.amr',
  '.m4b', '.mid', '.midi', '.ts', '.vorbis', '.spx', '.caf'
]);

const VIDEO_EXT = new Set([
  '.mp4', '.m4v', '.mkv', '.webm', '.avi', '.mov', '.wmv', '.flv',
  '.mpg', '.mpeg', '.3gp', '.ts', '.m2ts', '.vob', '.ogv', '.divx'
]);

const SUPPORTED = new Set([...AUDIO_EXT, ...VIDEO_EXT]);

function isMediaFile(filePath) {
  return SUPPORTED.has(path.extname(filePath).toLowerCase());
}

function isVideoFile(filePath) {
  return VIDEO_EXT.has(path.extname(filePath).toLowerCase());
}

function makeId(filePath) {
  return crypto.createHash('md5').update(filePath).digest('hex').slice(0, 16);
}

function cleanName(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function walk(dir, out = [], depth = 0) {
  if (depth > 12) return out;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.')) await walk(full, out, depth + 1);
    } else if (entry.isFile() && isMediaFile(full)) {
      out.push(full);
    }
  }
  return out;
}

async function parseMetadata(filePath) {
  const video = isVideoFile(filePath);
  const fallback = {
    id: makeId(filePath),
    path: filePath,
    title: cleanName(filePath),
    artist: 'فنان غير معروف',
    album: 'ألبوم غير معروف',
    duration: 0,
    cover: null,
    isVideo: video,
    addedAt: Date.now()
  };

  if (video) return fallback;

  try {
    const mm = await import('music-metadata');
    const meta = await mm.parseFile(filePath, { duration: true, skipCovers: false });
    const picture = meta.common.picture && meta.common.picture[0];
    let cover = null;
    if (picture && picture.data && picture.data.length < 6 * 1024 * 1024) {
      const mime = picture.format || 'image/jpeg';
      cover = `data:${mime};base64,${Buffer.from(picture.data).toString('base64')}`;
    }
    return {
      ...fallback,
      title: meta.common.title || fallback.title,
      artist: meta.common.artist || (meta.common.artists && meta.common.artists[0]) || fallback.artist,
      album: meta.common.album || fallback.album,
      duration: Math.round(meta.format.duration || 0),
      cover
    };
  } catch {
    return fallback;
  }
}

async function scanFolders(folders, existing = []) {
  const known = new Set(existing.map((t) => t.path));
  const found = [];
  for (const folder of folders) {
    const files = await walk(folder);
    for (const file of files) {
      if (!known.has(file)) {
        known.add(file);
        found.push(file);
      }
    }
  }

  const tracks = [];
  const CONCURRENCY = 8;
  let cursor = 0;
  async function worker() {
    while (cursor < found.length) {
      const file = found[cursor++];
      tracks.push(await parseMetadata(file));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return tracks;
}

async function refreshMetadata(paths) {
  const out = [];
  for (const filePath of paths) out.push(await parseMetadata(filePath));
  return out;
}

async function addPaths(paths, existing = []) {
  const stat = require('node:fs/promises').stat;
  const folders = [];
  const files = [];
  const known = new Set(existing.map((t) => t.path));
  for (const item of paths) {
    try {
      const info = await stat(item);
      if (info.isDirectory()) folders.push(item);
      else if (isMediaFile(item) && !known.has(item)) files.push(item);
    } catch {
      // ملف غير موجود، نتجاهله
    }
  }

  const scannedFolders = folders.length ? await scanFolders(folders, existing) : [];
  const uniqueFiles = [...new Set([...files, ...scannedFolders.map((t) => t.path)])]
    .filter((p) => !known.has(p));

  const added = [];
  for (const file of uniqueFiles) added.push(await parseMetadata(file));
  return { folders, tracks: added };
}

module.exports = { scanFolders, refreshMetadata, addPaths, parseMetadata, isMediaFile, isVideoFile, makeId, AUDIO_EXT, VIDEO_EXT };
