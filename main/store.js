'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');

let cache = null;

function storePath() {
  return path.join(app.getPath('userData'), 'wasel-library.json');
}

async function read() {
  if (cache) return cache;
  try {
    const raw = await fs.readFile(storePath(), 'utf8');
    cache = JSON.parse(raw);
  } catch {
    cache = { folders: [], tracks: [], favorites: [], settings: {} };
  }
  return cache;
}

async function write(data) {
  cache = { ...(await read()), ...data };
  await fs.mkdir(path.dirname(storePath()), { recursive: true });
  await fs.writeFile(storePath(), JSON.stringify(cache, null, 2), 'utf8');
  return cache;
}

module.exports = { read, write };
