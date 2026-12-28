// 의존성 없는 최소 ZIP 리더 (EPUB 메타데이터·표지 추출용). ZIP64 는 지원하지 않는다.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function openZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP 파일이 아닙니다');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    if (cdOff + cdSize > size) throw new Error('손상된 ZIP 파일입니다');
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOff);

    const entries = new Map();
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cdSize; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nlen = cd.readUInt16LE(p + 28);
      const xlen = cd.readUInt16LE(p + 30);
      const clen = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nlen);
      entries.set(name, { method, csize, usize, local });
      p += 46 + nlen + xlen + clen;
    }

    return {
      has: (name) => entries.has(name),
      read(name, max = 20 * 1024 * 1024) {
        const e = entries.get(name);
        if (!e) return null;
        if (e.usize > max || e.csize > max) throw new Error('항목이 너무 큽니다');
        const h = Buffer.alloc(30);
        fs.readSync(fd, h, 0, 30, e.local);
        if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('손상된 ZIP 항목입니다');
        const start = e.local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
        const data = Buffer.alloc(e.csize);
        fs.readSync(fd, data, 0, e.csize, start);
        if (e.method === 0) return data;
        if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: max });
        throw new Error('지원하지 않는 압축 방식입니다');
      },
      close() { fs.closeSync(fd); },
    };
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
}
