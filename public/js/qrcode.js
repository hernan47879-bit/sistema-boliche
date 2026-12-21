/* Pure-JS ISO/IEC 18004 QR Code Generator (Versions 1-10, ECC Level M, Byte Mode)
 * Self-contained: zero external dependencies, works offline & on Railway.
 */
(function (global) {
  'use strict';

  // GF(256) exp/log tables with primitive polynomial 0x11D
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      for (let j = 0; j < ecLen - 1; j++) {
        res[j] = res[j + 1];
      }
      res[ecLen - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) {
          res[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return res;
  }

  // ISO/IEC 18004 Level M (format indicator = 00) specs for versions 1..10
  // [ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw, alignCenters]
  const VERSION_SPECS_M = [
    null,
    [10, 1, 16, 0, 0, []],                  // V1 (21x21)  - max 14 bytes
    [16, 1, 28, 0, 0, [6, 18]],             // V2 (25x25)  - max 26 bytes
    [26, 1, 44, 0, 0, [6, 22]],             // V3 (29x29)  - max 42 bytes
    [18, 2, 32, 0, 0, [6, 26]],             // V4 (33x33)  - max 62 bytes
    [24, 2, 43, 0, 0, [6, 30]],             // V5 (37x37)  - max 84 bytes
    [16, 4, 27, 0, 0, [6, 34]],             // V6 (41x41)  - max 106 bytes
    [18, 4, 31, 0, 0, [6, 22, 38]],         // V7 (45x45)  - max 122 bytes
    [22, 2, 38, 2, 39, [6, 24, 42]],        // V8 (49x49)  - max 152 bytes
    [22, 3, 36, 2, 37, [6, 26, 46]],        // V9 (53x53)  - max 180 bytes
    [26, 4, 43, 1, 44, [6, 28, 50]]         // V10 (57x57) - max 213 bytes
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const utf8 = unescape(encodeURIComponent(str));
    const arr = [];
    for (let i = 0; i < utf8.length; i++) arr.push(utf8.charCodeAt(i));
    return arr;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v < VERSION_SPECS_M.length; v++) {
      const [, g1b, g1d, g2b, g2d] = VERSION_SPECS_M[v];
      const totalDataCw = g1b * g1d + g2b * g2d;
      const charCountBits = v <= 9 ? 8 : 16;
      const totalBitsNeeded = 4 + charCountBits + byteLen * 8;
      if (totalBitsNeeded <= totalDataCw * 8) return v;
    }
    throw new Error('URL demasiado larga para código QR (máximo 213 bytes)');
  }

  function encodeDataCodewords(bytes, version) {
    const [, g1b, g1d, g2b, g2d] = VERSION_SPECS_M[version];
    const totalDataCw = g1b * g1d + g2b * g2d;
    const capacityBits = totalDataCw * 8;
    const bits = [];

    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Mode indicator: Byte = 0100
    pushBits(0b0100, 4);
    // Character count indicator
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    // Data bytes
    for (const b of bytes) pushBits(b, 8);
    // Terminator (up to 4 zeros)
    const term = Math.min(4, capacityBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const cw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let val = 0;
      for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
      cw.push(val);
    }
    // Pad codewords 0xEC, 0x11
    let padToggle = true;
    while (cw.length < totalDataCw) {
      cw.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }
    return cw;
  }

  function interleaveBlocks(dataCw, version) {
    const [ecLen, g1b, g1d, g2b, g2d] = VERSION_SPECS_M[version];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1b; i++) {
      const blk = dataCw.slice(offset, offset + g1d);
      offset += g1d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, ecLen));
    }
    for (let i = 0; i < g2b; i++) {
      const blk = dataCw.slice(offset, offset + g2d);
      offset += g2d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, ecLen));
    }

    const result = [];
    const maxDataLen = Math.max(g1d, g2d);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) result.push(blk[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const ec of ecBlocks) {
        result.push(ec[i]);
      }
    }
    return result;
  }

  function computeFormatBits(mask) {
    // Level M = 00 (2 bits) + mask (3 bits) -> 5 bits
    const data = (0b00 << 3) | mask;
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (version << 12) | rem;
  }

  function buildBaseMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Int8Array(size)); // 0/1
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size)); // 1 = function module

    function setFunc(r, c, dark) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }

    function drawFinder(top, left) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          const dark = dist !== 2 && dist !== 4;
          setFunc(r, c, dark);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const centers = VERSION_SPECS_M[version][5];
    for (const r of centers) {
      for (const c of centers) {
        if (isFunc[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(r + dr, c + dc, dist !== 1);
          }
        }
      }
    }

    // Dark module
    setFunc(size - 8, 8, true);

    // Reserve format info areas
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = size - 8; i < size; i++) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }

    // Version info areas (version >= 7)
    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const dark = Boolean((vBits >>> i) & 1);
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }

    return { size, modules, isFunc };
  }

  function placeDataBits(base, codewords) {
    const { size, modules, isFunc } = base;
    const totalBits = codewords.length * 8;
    let bitIdx = 0;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // skip vertical timing column
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c]) {
            let dark = 0;
            if (bitIdx < totalBits) {
              dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            }
            modules[r][c] = dark;
            bitIdx++;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function applyMaskAndFormat(base, mask) {
    const { size, modules, isFunc } = base;
    const grid = modules.map((row) => Int8Array.from(row));

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCondition(mask, r, c)) {
          grid[r][c] ^= 1;
        }
      }
    }

    const fmt = computeFormatBits(mask);
    // Top-left around finder
    for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> (14 - i)) & 1;
    grid[8][7] = (fmt >>> 8) & 1;
    grid[8][8] = (fmt >>> 7) & 1;
    grid[7][8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> (14 - i)) & 1;

    // Top-right & bottom-left
    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fmt >>> i) & 1;
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;

    return grid;
  }

  function penaltyScore(grid) {
    const size = grid.length;
    let penalty = 0;

    // Rule 1: runs of 5+ same color in rows and cols
    for (let r = 0; r < size; r++) {
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runLen = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += grid[r][c];
    }
    const percent = (dark * 100) / (size * size);
    const k = Math.floor(Math.abs(percent - 50) / 5);
    penalty += k * 10;

    return penalty;
  }

  function encode(text) {
    const bytes = toUtf8Bytes(String(text || ''));
    const version = pickVersion(bytes.length);
    const dataCw = encodeDataCodewords(bytes, version);
    const fullCw = interleaveBlocks(dataCw, version);
    const base = buildBaseMatrix(version);
    placeDataBits(base, fullCw);

    let bestGrid = null;
    let bestPenalty = Infinity;
    let bestMask = 0;
    for (let m = 0; m < 8; m++) {
      const candidate = applyMaskAndFormat(base, m);
      const score = penaltyScore(candidate);
      if (score < bestPenalty) {
        bestPenalty = score;
        bestGrid = candidate;
        bestMask = m;
      }
    }
    return {
      version,
      mask: bestMask,
      size: bestGrid.length,
      modules: bestGrid
    };
  }

  function renderToCanvas(canvas, text, options = {}) {
    const qr = encode(text);
    const pixelSize = options.size || 600;
    const quietZone = options.quietZone ?? 4;
    const fg = options.fg || '#09090D';
    const bg = options.bg || '#FFFFFF';

    const totalModules = qr.size + quietZone * 2;
    const cellSize = Math.floor(pixelSize / totalModules);
    const actualSize = cellSize * totalModules;

    canvas.width = actualSize;
    canvas.height = actualSize;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, actualSize, actualSize);

    ctx.fillStyle = fg;
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect((c + quietZone) * cellSize, (r + quietZone) * cellSize, cellSize, cellSize);
        }
      }
    }
    return qr;
  }

  function toDataURL(text, options = {}) {
    const canvas = document.createElement('canvas');
    renderToCanvas(canvas, text, options);
    return canvas.toDataURL('image/png');
  }

  function renderBrandedPosterDataURL(text, venueName = 'LA MANSION 247', contactLine = '') {
    const W = 1200;
    const H = 1600;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Deep black & bordó background
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#09090B');
    grad.addColorStop(0.5, '#1A070D');
    grad.addColorStop(1, '#070709');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Outer bordó border
    ctx.strokeStyle = '#9B1431';
    ctx.lineWidth = 10;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(68, 68, W - 136, H - 136);

    // Header Title
    ctx.fillStyle = '#E4E4E7';
    ctx.textAlign = 'center';
    ctx.font = '700 32px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('BARRA · CARTA DE PRECIOS', W / 2, 175);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 84px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(venueName.toUpperCase(), W / 2, 278);

    // Bordó accent divider
    ctx.fillStyle = '#B91C3C';
    ctx.fillRect(W / 2 - 150, 316, 300, 6);

    // White QR Container Card
    const cardSize = 820;
    const cardX = (W - cardSize) / 2;
    const cardY = 390;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardSize, cardSize, 36);
    ctx.fill();

    // Draw crisp QR centered inside card
    const qrCanvas = document.createElement('canvas');
    renderToCanvas(qrCanvas, text, { size: 740, quietZone: 3, fg: '#09090D', bg: '#FFFFFF' });
    const qrX = cardX + Math.floor((cardSize - qrCanvas.width) / 2);
    const qrY = cardY + Math.floor((cardSize - qrCanvas.height) / 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrCanvas, qrX, qrY);

    // Footer instruction
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 44px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('ESCANEÁ EL QR CON TU CELULAR', W / 2, 1320);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 30px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('Consultá los tragos, cervezas y precios actualizados', W / 2, 1385);

    ctx.fillStyle = '#E4E4E7';
    ctx.font = '600 24px ui-monospace, SFMono-Regular, monospace';
    const bottomText = contactLine || (text.length > 56 ? text.slice(0, 56) + '…' : text);
    ctx.fillText(bottomText, W / 2, 1470);

    return canvas.toDataURL('image/png');
  }

  const api = { encode, renderToCanvas, toDataURL, renderBrandedPosterDataURL };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.MansionQR = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
