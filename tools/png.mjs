// Dependency-free codec for the 8-bit, non-interlaced RGB(A) textures used in the asset bakes.
import { readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(name, bytes) {
  const buf = Buffer.alloc(12 + bytes.length);
  buf.writeUInt32BE(bytes.length, 0);
  buf.write(name, 4);
  buf.set(bytes, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
  return buf;
}

export function writePNG(path, width, height, data) {
  const channels = data.length / (width * height);
  if (channels !== 3 && channels !== 4) throw Error('Expected RGB or RGBA bytes');
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 6;
  const stride = width * channels;
  const pixels = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) pixels.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  writeFileSync(path, Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', [])]));
}

function paeth(a, b, c) {
  const x = Math.abs(b - c), y = Math.abs(a - c), z = Math.abs(a + b - 2 * c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

export function readPNG(path) {
  const src = readFileSync(path);
  if (!src.subarray(0, 8).equals(signature) || src[24] !== 8 || ![2, 6].includes(src[25]) || src[28]) {
    throw Error('Expected 8-bit RGB or RGBA PNG without interlacing at ' + path);
  }
  const width = src.readUInt32BE(16), height = src.readUInt32BE(20);
  const parts = [];
  for (let i = 8; i < src.length;) {
    const length = src.readUInt32BE(i);
    if (src.toString('ascii', i + 4, i + 8) === 'IDAT') parts.push(src.subarray(i + 8, i + 8 + length));
    i += length + 12;
  }
  const bytes = inflateSync(Buffer.concat(parts));
  const channels = src[25] === 2 ? 3 : 4;
  const stride = width * channels;
  if (bytes.length !== (stride + 1) * height) throw Error('Unexpected PNG scanline size');
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0, i = 0; y < height; y++) {
    const filter = bytes[i++];
    if (filter > 4) throw Error('Unknown PNG filter');
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++, i++) {
        const a = x ? bytes[i - channels] : 0;
        const b = y ? bytes[i - stride - 1] : 0;
        const d = y && x ? bytes[i - stride - channels - 1] : 0;
        bytes[i] += filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, d) : 0;
        data[(y * width + x) * 4 + c] = bytes[i];
      }
    }
  }
  return { width, height, data };
}
