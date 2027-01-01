const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const outputDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(outputDir, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), 8 + data.length);
  return result;
}

function png(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    rows.push(row);
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const inOuter = Math.hypot(Math.max(Math.abs(nx - 0.5) - 0.41, 0), Math.max(Math.abs(ny - 0.5) - 0.41, 0)) <= 0.09;
      let white = false;
      const stem = nx >= 0.27 && nx <= 0.39 && ny >= 0.22 && ny <= 0.79;
      const bowlOuter = ((nx - 0.52) / 0.25) ** 2 + ((ny - 0.38) / 0.19) ** 2 <= 1;
      const bowlInner = ((nx - 0.52) / 0.13) ** 2 + ((ny - 0.38) / 0.075) ** 2 <= 1;
      white = stem || (bowlOuter && !bowlInner && nx >= 0.34);
      const offset = 1 + x * 4;
      if (inOuter) {
        row[offset] = white ? 255 : 22;
        row[offset + 1] = white ? 255 : 167;
        row[offset + 2] = white ? 255 : 101;
        row[offset + 3] = 255;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const iconSizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const images = new Map(iconSizes.map((size) => [size, png(size)]));
fs.writeFileSync(path.join(outputDir, 'icon.png'), images.get(1024));

const icoEntries = [16, 32, 48, 64, 128, 256].map((size) => {
  const image = images.get(size);
  return { size, image };
});
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoEntries.length, 4);
let icoOffset = 6 + icoEntries.length * 16;
const icoDirectory = [];
for (const entry of icoEntries) {
  const record = Buffer.alloc(16);
  record[0] = entry.size === 256 ? 0 : entry.size;
  record[1] = record[0];
  record.writeUInt16LE(0, 4);
  record.writeUInt16LE(0, 6);
  record.writeUInt32LE(entry.image.length, 8);
  record.writeUInt32LE(icoOffset, 16 - 4);
  icoOffset += entry.image.length;
  icoDirectory.push(record);
}
fs.writeFileSync(path.join(outputDir, 'icon.ico'), Buffer.concat([icoHeader, ...icoDirectory, ...icoEntries.map((entry) => entry.image)]));

const icnsEntries = [
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
].map(([type, size]) => chunk(type, images.get(size)));
const icnsLength = 8 + icnsEntries.reduce((total, entry) => total + entry.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 'ascii');
icnsHeader.writeUInt32BE(icnsLength, 4);
fs.writeFileSync(path.join(outputDir, 'icon.icns'), Buffer.concat([icnsHeader, ...icnsEntries]));

console.log('Generated LeafCraft icons in ' + outputDir);
