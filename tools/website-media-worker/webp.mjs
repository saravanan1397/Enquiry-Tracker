import { base64, fail } from './security.mjs';

// Restrict uploads to static WebP. The browser optimizes the pixels; this
// parser independently bounds the container and removes metadata/trailing data.
// It does not decode the compressed pixel bitstream.
export function cleanWebp(data) {
  const invalid = () => fail(400, 'Choose a valid, small, static WebP image.');
  if (typeof data !== 'string' || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > 700000) invalid();
  let raw;
  try {
    const encoded = data.slice(data.indexOf(',') + 1);
    if (typeof Uint8Array.fromBase64 === 'function') raw = Uint8Array.fromBase64(encoded);
    else {
      const binary = atob(encoded);
      raw = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) raw[i] = binary.charCodeAt(i);
    }
  } catch { invalid(); }
  if (raw.length < 20 || raw.length > 512 * 1024) invalid();
  const view = new DataView(raw.buffer);
  const tag = offset => String.fromCharCode(...raw.subarray(offset, offset + 4));
  const u24 = o => raw[o] | raw[o+1] << 8 | raw[o+2] << 16;
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) !== raw.length - 8) invalid();
  const chunks = [], seen = new Set();
  let width, height, extended, offset = 12, imageCount = 0;
  while (offset < raw.length) {
    if (offset + 8 > raw.length) invalid();
    const kind = tag(offset), size = view.getUint32(offset + 4, true);
    const start = offset + 8, end = start + size, next = end + (size & 1);
    if (next > raw.length || seen.has(kind)) invalid();
    seen.add(kind);
    if (kind === 'VP8X') {
      if (offset !== 12 || size !== 10 || (raw[start] & 0xc3) || raw[start+1] || raw[start+2] || raw[start+3]) invalid();
      extended = [u24(start+4) + 1, u24(start+7) + 1];
      const chunk = raw.slice(offset, next);
      chunk[8] &= 0x10; // Keep alpha only; drop metadata flags.
      chunks.push(chunk);
    } else if (kind === 'VP8 ' || kind === 'VP8L') {
      if (++imageCount !== 1) invalid();
      if (kind === 'VP8 ') {
        if (size < 10 || (raw[start] & 1) || raw[start+3] !== 0x9d || raw[start+4] !== 1 || raw[start+5] !== 0x2a) invalid();
        width = view.getUint16(start+6, true) & 0x3fff;
        height = view.getUint16(start+8, true) & 0x3fff;
      } else {
        if (size < 5 || raw[start] !== 0x2f || raw[start+4] >> 5) invalid();
        width = 1 + (raw[start+1] | (raw[start+2] & 63) << 8);
        height = 1 + ((raw[start+2] >> 6) | raw[start+3] << 2 | (raw[start+4] & 15) << 10);
      }
      chunks.push(raw.slice(offset, next));
    } else if (kind === 'ALPH') {
      if (!extended || imageCount || size < 1) invalid();
      chunks.push(raw.slice(offset, next));
    } else if (!['EXIF', 'XMP ', 'ICCP'].includes(kind)) invalid();
    offset = next;
  }
  if (imageCount !== 1 || !width || !height || width > 1920 || height > 1920 ||
      (extended && (extended[0] !== width || extended[1] !== height)) ||
      (seen.has('ALPH') && (!seen.has('VP8 ') || !extended))) invalid();
  const length = 12 + chunks.reduce((n, c) => n + c.length, 0);
  const output = new Uint8Array(length);
  output.set(raw.subarray(0, 12));
  new DataView(output.buffer).setUint32(4, length - 8, true);
  let pos = 12;
  for (const chunk of chunks) { output.set(chunk, pos); pos += chunk.length; }
  return base64(output);
}
