'use strict';

const store = require('./store');

const packs = {
  ar: require('../lang/ar.json'),
  en: require('../lang/en.json')
};

let current = 'ar';

function t(key, vars = {}) {
  const template = packs[current]?.[key] ?? packs.ar[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? ''));
}

async function init() {
  const data = await store.read();
  current = packs[data.settings?.language] ? data.settings.language : 'ar';
  return current;
}

async function set(language) {
  if (!packs[language]) return current;
  current = language;
  const data = await store.read();
  await store.write({ settings: { ...(data.settings || {}), language } });
  return current;
}

function get() {
  return {
    language: current,
    dir: current === 'ar' ? 'rtl' : 'ltr',
    strings: { ...packs[current] }
  };
}

module.exports = { init, set, get, t, available: () => Object.keys(packs) };
