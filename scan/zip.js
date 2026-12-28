// Creates a ZIP file without compression (photos are already compressed). This file knows nothing about the app.
// Format: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT

const CRC_TABLE = new Uint32Array(256).map(function (_, value) {
  for (let i = 0; i < 8; i++) {
    value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

function checksum(bytes) {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}

// Numbers as bytes: numbers([value, size in bytes], ...)
function numbers(...values) {
  return new Uint8Array(values.flatMap(([value, size]) => Array.from({ length: size }, (_, i) => value >>> (8 * i) & 0xFF)));
}

// files: [{ name, content (text or blob) }]
export async function createZip(files) {
  const now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  const parts = [], directory = [];
  let position = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const content = new Uint8Array(await new Blob([file.content]).arrayBuffer());
    // Version, names are UTF-8, no compression, time, date, checksum, size (compressed and original), length of the name
    const info = numbers([20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2], [checksum(content), 4], [content.length, 4],
      [content.length, 4], [name.length, 2], [0, 2]);
    parts.push(numbers([0x04034B50, 4]), info, name, content);
    directory.push(numbers([0x02014B50, 4], [20, 2]), info, numbers([0, 2], [0, 2], [0, 2], [0, 4], [position, 4]), name);
    position += 4 + info.length + name.length + content.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = numbers([0x06054B50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [directorySize, 4],
    [position, 4], [0, 2]);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
