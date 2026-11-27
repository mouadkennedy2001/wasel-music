'use strict';

/* نسخ أيقونة التطبيق من جذر المشروع إلى مجلد الأصول مع التحقق من صحتها */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = path.join(root, 'icon.png');
const target = path.join(root, 'assets', 'icon.png');

const data = fs.readFileSync(source);
if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
  throw new Error('icon.png ليس ملف PNG صالحاً');
}

const width = data.readUInt32BE(16);
const height = data.readUInt32BE(20);
if (width < 256 || height < 256) {
  throw new Error(`الأيقونة صغيرة جداً (${width}x${height})؛ يلزم 256x256 على الأقل`);
}

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
console.log(`تم نسخ الأيقونة (${width}x${height}) إلى assets/icon.png`);
