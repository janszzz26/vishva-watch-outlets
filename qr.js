/* ============================================================================
 * VISHVA WATCH OUTLET — Real Pure-JS QR Code Encoder (ISO/IEC 18004 Byte Mode)
 * Supports Versions 1–10 with Error Correction Level M (15% recovery).
 * Renders crisp, scannable SVG with optional DuitNow-styled center badge.
 * Zero external dependencies — works offline and over file://.
 * ============================================================================ */
(function (global) {
  'use strict';

  // GF(256) with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = x << 1;
    if (x & 256) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Error Correction Level M specs for versions 1..10
  // [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
  const SPECS_M = {
    1:  [26,  10, 1, 16, 0, 0, []],
    2:  [44,  16, 1, 28, 0, 0, [6, 18]],
    3:  [70,  26, 1, 44, 0, 0, [6, 22]],
    4:  [100, 18, 2, 32, 0, 0, [6, 26]],
    5:  [134, 24, 2, 43, 0, 0, [6, 30]],
    6:  [172, 16, 4, 27, 0, 0, [6, 34]],
    7:  [196, 18, 4, 31, 0, 0, [6, 22, 38]],
    8:  [242, 22, 2, 38, 2, 39, [6, 24, 42]],
    9:  [292, 22, 3, 36, 2, 37, [6, 26, 46]],
    10: [346, 26, 4, 43, 1, 44, [6, 28, 50]]
  };

  function getBytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 128) out.push(c);
      else if (c < 2048) { out.push((c >> 6) | 192, (c & 63) | 128); }
      else { out.push((c >> 12) | 224, ((c >> 6) & 63) | 128, (c & 63) | 128); }
    }
    return out;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const [, , g1b, g1d, g2b, g2d] = SPECS_M[v];
      const dataBytes = g1b * g1d + g2b * g2d;
      const countBits = v <= 9 ? 8 : 16;
      const capacity = Math.floor((dataBytes * 8 - 4 - countBits) / 8);
      if (byteLen <= capacity) return v;
    }
    return 10;
  }

  function buildCodewords(bytes, version) {
    const [, ecPerBlock, g1b, g1d, g2b, g2d] = SPECS_M[version];
    const totalData = g1b * g1d + g2b * g2d;
    const countBits = version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
    const payload = bytes.slice(0, maxBytes);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(payload.length, countBits);
    for (const b of payload) pushBits(b, 8);

    // Terminator
    const totalBits = totalData * 8;
    const term = Math.min(4, totalBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (data.length < totalData) {
      data.push(pads[p++ % 2]);
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1b; i++) {
      const blk = Uint8Array.from(data.slice(offset, offset + g1d));
      offset += g1d;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }
    for (let i = 0; i < g2b; i++) {
      const blk = Uint8Array.from(data.slice(offset, offset + g2d));
      offset += g2d;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    const result = [];
    const maxDataLen = Math.max(g1d, g2d);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) result.push(blk[i]);
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const blk of ecBlocks) if (i < blk.length) result.push(blk[i]);
    }
    return result;
  }

  function makeMatrix(version) {
    const size = version * 4 + 17;
    const m = Array.from({ length: size }, () => new Array(size).fill(null));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    const setMod = (r, c, val, isRes = true) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      m[r][c] = val ? 1 : 0;
      if (isRes) reserved[r][c] = true;
    };

    const placeFinder = (tr, tc) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = tr + dr, c = tc + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          if (!inBox) {
            setMod(r, c, 0);
          } else {
            const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
            const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
            setMod(r, c, onBorder || inCore ? 1 : 0);
          }
        }
      }
    };

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Alignment patterns
    const centers = SPECS_M[version][6];
    for (const r of centers) {
      for (const c of centers) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const onOuter = Math.abs(dr) === 2 || Math.abs(dc) === 2;
            const isCenter = dr === 0 && dc === 0;
            setMod(r + dr, c + dc, onOuter || isCenter ? 1 : 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setMod(6, i, i % 2 === 0 ? 1 : 0);
      if (!reserved[i][6]) setMod(i, 6, i % 2 === 0 ? 1 : 0);
    }

    // Dark module
    setMod(size - 8, 8, 1);

    // Reserve format info areas
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        if (!reserved[8][i]) { m[8][i] = 0; reserved[8][i] = true; }
        if (!reserved[i][8]) { m[i][8] = 0; reserved[i][8] = true; }
      }
    }
    for (let i = 0; i < 8; i++) {
      if (!reserved[8][size - 1 - i]) { m[8][size - 1 - i] = 0; reserved[8][size - 1 - i] = true; }
      if (i < 7 && !reserved[size - 1 - i][8]) { m[size - 1 - i][8] = 0; reserved[size - 1 - i][8] = true; }
    }

    // Reserve version info areas for v >= 7
    if (version >= 7) {
      const vBits = calcVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >> i) & 1;
        const a = Math.floor(i / 3);
        const b = i % 3 + size - 11;
        setMod(a, b, bit);
        setMod(b, a, bit);
      }
    }

    return { m, reserved, size };
  }

  function calcVersionBits(version) {
    let d = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((d >> i) & 1) d ^= 0x1f25 << (i - 12);
    }
    return (version << 12) | d;
  }

  function calcFormatBits(mask) {
    // ECC Level M = 00
    const data = (0b00 << 3) | mask;
    let d = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((d >> i) & 1) d ^= 0x537 << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function applyFormat(matrix, size, mask) {
    const bits = calcFormatBits(mask);
    for (let i = 0; i <= 5; i++) matrix[8][i] = (bits >> (14 - i)) & 1;
    matrix[8][7] = (bits >> 8) & 1;
    matrix[8][8] = (bits >> 7) & 1;
    matrix[7][8] = (bits >> 6) & 1;
    for (let i = 0; i <= 5; i++) matrix[5 - i][8] = (bits >> (5 - i)) & 1;

    for (let i = 0; i < 8; i++) matrix[8][size - 1 - i] = (bits >> i) & 1;
    for (let i = 0; i < 7; i++) matrix[size - 1 - i][8] = (bits >> (14 - i)) & 1;
    matrix[size - 8][8] = 1;
  }

  function maskFn(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      default: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
    }
  }

  function encodeMatrix(text) {
    const bytes = getBytes(text);
    const version = pickVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const { m, reserved, size } = makeMatrix(version);

    // Place data bits in zig-zag
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let up = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = up ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (reserved[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          m[r][c] = bit;
        }
      }
      up = !up;
    }

    // Apply mask 0 (clean aesthetic balance) + format bits
    const bestMask = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskFn(bestMask, r, c)) {
          m[r][c] ^= 1;
        }
      }
    }
    applyFormat(m, size, bestMask);
    return { matrix: m, size, version };
  }

  // Build EMVCo / DuitNow-inspired payload string with CRC16-CCITT
  function crc16(str) {
    let crc = 0xFFFF;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xFFFF;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function tlv(id, val) {
    const len = String(val.length).padStart(2, '0');
    return id + len + val;
  }

  function buildDuitNowPayload(amountRM, refId) {
    const amtStr = Number(amountRM).toFixed(2);
    const merchantInfo = tlv('00', 'MY.DUITNOW.DEMO') + tlv('01', 'VWO-KL-884200');
    const refInfo = tlv('05', String(refId).slice(0, 20));
    const raw =
      tlv('00', '01') +
      tlv('01', '12') + // dynamic QR
      tlv('26', merchantInfo) +
      tlv('52', '5094') + // jewelry/watches MCC
      tlv('53', '458') +  // MYR ISO 4217
      tlv('54', amtStr) +
      tlv('58', 'MY') +
      tlv('59', 'VISHVA WATCH OUTLET') +
      tlv('60', 'KUALA LUMPUR') +
      tlv('62', refInfo) +
      '6304';
    return raw + crc16(raw);
  }

  function renderQRSVG(text, opts) {
    const o = Object.assign({
      size: 240,
      fg: '#0B0D10',
      bg: '#FFFFFF',
      quiet: 3,
      showBadge: true,
      badgeColor: '#E1115C'
    }, opts || {});

    const { matrix, size } = encodeMatrix(text);
    const total = size + o.quiet * 2;
    let paths = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!matrix[r][c]) continue;
        // Skip small center square if badge enabled (well within ECC M 15% recovery)
        if (o.showBadge) {
          const mid = size / 2;
          const pad = Math.max(2.2, size * 0.068);
          if (Math.abs(r + 0.5 - mid) < pad && Math.abs(c + 0.5 - mid) < pad) continue;
        }
        paths += `M${c + o.quiet},${r + o.quiet}h1v1h-1z`;
      }
    }

    let badge = '';
    if (o.showBadge) {
      const half = total / 2;
      const bw = Math.max(4.8, size * 0.145);
      const bx = half - bw / 2;
      const by = half - bw / 2;
      badge = `
        <rect x="${(bx - 0.55).toFixed(2)}" y="${(by - 0.55).toFixed(2)}" width="${(bw + 1.1).toFixed(2)}" height="${(bw + 1.1).toFixed(2)}" rx="1.2" fill="${o.bg}"/>
        <rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${bw.toFixed(2)}" height="${bw.toFixed(2)}" rx="0.95" fill="${o.badgeColor}"/>
        <text x="${half.toFixed(2)}" y="${(half + 1.1).toFixed(2)}" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-weight="800" font-size="${(bw * 0.42).toFixed(2)}" letter-spacing="0.02">DN</text>
      `;
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${o.size}" height="${o.size}" shape-rendering="geometricPrecision" role="img" aria-label="DuitNow QR Code">
      <rect width="${total}" height="${total}" rx="1.5" fill="${o.bg}"/>
      <path d="${paths}" fill="${o.fg}"/>
      ${badge}
    </svg>`;
  }

  global.VWO_QR = {
    encodeMatrix,
    buildDuitNowPayload,
    renderQRSVG
  };
})(window);
