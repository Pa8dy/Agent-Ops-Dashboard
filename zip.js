'use strict';
// Minimal zip reader and writer on Node's own zlib. Stored and deflate entries only.
// readZip is strict: it refuses anything that could write outside a folder, hide a link,
// or inflate past what the archive declares.
const zlib = require('zlib');

const EXTS = new Set(['json', 'css', 'html', 'md', 'svg', 'png', 'jpg', 'webp', 'woff2', 'woff', 'wav', 'mp3', 'ogg']);
const LIMITS = { maxFiles: 500, maxTotal: 20 * 1024 * 1024, maxFile: 5 * 1024 * 1024, exts: EXTS };

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function checkName(name, exts) {
  const bad = (why) => { throw new Error('Unsafe entry "' + name.slice(0, 80).replace(/[^\x20-\x7e]/g, '?') + '": ' + why); };
  if (!name) bad('empty name');
  if (/[\0-\x1f\x7f]/.test(name)) bad('control characters');
  if (name.indexOf('\\') >= 0) bad('backslash in path');
  if (name[0] === '/' || /^[a-zA-Z]:/.test(name)) bad('absolute path');
  const segs = name.replace(/\/$/, '').split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) bad('path traversal or empty segment');
  if (segs.some((s) => /[<>:"|?*]/.test(s) || /[. ]$/.test(s))) bad('name not portable to Windows');
  if (name.endsWith('/')) return;
  const m = /\.([A-Za-z0-9]+)$/.exec(segs[segs.length - 1]);
  if (!m || !exts.has(m[1].toLowerCase())) bad('file type not allowed');
}

function readZip(buf, limits) {
  const L = Object.assign({}, LIMITS, limits);
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('Not a zip file');
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Not a zip file (no end record)');
  const count = buf.readUInt16LE(e + 10), cdSize = buf.readUInt32LE(e + 12), cdOff = buf.readUInt32LE(e + 16);
  if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) throw new Error('Zip64 archives are not supported');
  if (count > L.maxFiles) throw new Error('Too many files (limit ' + L.maxFiles + ')');
  if (cdOff + cdSize > e) throw new Error('Corrupt zip directory');
  const out = [], seen = new Set(), files = new Set();
  let p = cdOff, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const madeBy = buf.readUInt16LE(p + 4), flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const eattr = buf.readUInt32LE(p + 38), lho = buf.readUInt32LE(p + 42);
    if (p + 46 + nl > buf.length) throw new Error('Corrupt zip directory');
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    checkName(name, L.exts);
    if ((madeBy >> 8) === 3 && (((eattr >>> 16) & 0xF000) === 0xA000)) throw new Error('Unsafe entry "' + name + '": links are not allowed');
    if (eattr & 0x400) throw new Error('Unsafe entry "' + name + '": links are not allowed');
    const low = name.toLowerCase();
    if (seen.has(low)) throw new Error('Duplicate or case-colliding entry "' + name + '"');
    seen.add(low);
    if (name.endsWith('/')) continue;
    files.add(low);
    if (flags & 1) throw new Error('Encrypted entries are not supported');
    if (method !== 0 && method !== 8) throw new Error('Unsupported compression in "' + name + '"');
    if (csize === 0xFFFFFFFF || usize === 0xFFFFFFFF) throw new Error('Zip64 entries are not supported');
    if (usize > L.maxFile) throw new Error('"' + name + '" is larger than ' + (L.maxFile >> 20) + ' MB');
    total += usize;
    if (total > L.maxTotal) throw new Error('Unpacked size is over ' + (L.maxTotal >> 20) + ' MB');
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('Corrupt local header for "' + name + '"');
    const lnl = buf.readUInt16LE(lho + 26), lxl = buf.readUInt16LE(lho + 28);
    if (buf.toString('utf8', lho + 30, lho + 30 + lnl) !== name) throw new Error('Local and central names differ for "' + name + '"');
    const start = lho + 30 + lnl + lxl;
    if (start + csize > cdOff) throw new Error('Entry "' + name + '" runs past its bounds');
    const raw = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw;
    else {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, usize) }); } catch (err) { throw new Error('"' + name + '" does not inflate to its declared size'); }
    }
    if (data.length !== usize) throw new Error('"' + name + '" size does not match its header');
    if (crc32(data) !== crc) throw new Error('"' + name + '" failed its checksum');
    out.push({ name, data: Buffer.from(data) });
  }
  // A file may not also be a folder (a.css and a.css/b.css).
  seen.forEach((nm) => { const segs = nm.replace(/\/$/, '').split('/'); for (let i = 1; i < segs.length; i++) if (files.has(segs.slice(0, i).join('/'))) throw new Error('Entry "' + nm + '" collides with a file of the same name'); });
  return out;
}

function writeZip(entries) {
  const parts = [], cd = [];
  let off = 0;
  entries.forEach((en) => {
    const name = Buffer.from(en.name, 'utf8'), data = Buffer.from(en.data);
    const def = zlib.deflateRawSync(data, { level: 9 });
    const method = def.length < data.length ? 8 : 0, body = method ? def : data, crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); // fixed 1980-01-01 so output is reproducible
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, name, body); cd.push(ch, name);
    off += 30 + name.length + body.length;
  });
  const cdBuf = Buffer.concat(cd), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat(parts.concat([cdBuf, end]));
}

module.exports = { readZip, writeZip, crc32, EXTS };
