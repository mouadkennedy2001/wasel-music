'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

let ffmpegBinary = null;
try {
  ffmpegBinary = require('ffmpeg-static');
} catch {
  ffmpegBinary = null;
}

const cacheDir = path.join(os.tmpdir(), 'wasel-music-transcode');

function hashFile(filePath) {
  return crypto.createHash('md5').update(filePath).digest('hex');
}

function getBinary() {
  if (!ffmpegBinary || !require('node:fs').existsSync(ffmpegBinary)) return null;
  return ffmpegBinary;
}

async function transcode(filePath, isVideo = false) {
  const binary = getBinary();
  if (!binary) {
    const err = new Error('ffmpeg غير متوفر');
    err.code = 'NO_FFMPEG';
    throw err;
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const name = hashFile(filePath);
  const output = path.join(cacheDir, isVideo ? `${name}.mp4` : `${name}.opus.webm`);

  try {
    await fs.access(output);
    return { path: output, transcoded: true, cached: true };
  } catch {
    // لا يوجد ملف مخزن مؤقتاً، نبدأ التحويل
  }

  const args = isVideo
    ? ['-y', '-hide_banner', '-loglevel', 'error', '-i', filePath,
       '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
       '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
       '-movflags', '+faststart', output]
    : ['-y', '-hide_banner', '-loglevel', 'error', '-i', filePath,
       '-vn', '-c:a', 'libopus', '-b:a', '192k', output];

  await new Promise((resolve, reject) => {
    const proc = spawn(binary, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg فشل (${code}): ${stderr.slice(-500)}`));
    });
  });

  return { path: output, transcoded: true, cached: false };
}

async function clearCache() {
  try {
    const entries = await fs.readdir(cacheDir);
    await Promise.all(entries.map((f) => fs.rm(path.join(cacheDir, f), { force: true })));
  } catch {
    // تجاهل
  }
}

// نحتفظ بالنسخ المحوّلة في المجلد المؤقت بين التشغيلات لتسريع إعادة فتح الملفات،
// ويتم تنظيفها عند "إفراغ المكتبة" من الواجهة.
module.exports = { transcode, clearCache, hasFfmpeg: () => Boolean(getBinary()) };
