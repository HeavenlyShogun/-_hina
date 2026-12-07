import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = clamp(a);
  if (alpha <= 0) return;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = Math.min(255, Math.round(255 * (alpha + (buf[idx + 3] / 255) * inv)));
}

function sdfRoundedRect(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - halfW + radius;
  const dy = Math.abs(py - cy) - halfH + radius;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby || 1;
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq);
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

function drawMonogramM(px, py, cx, cy, scale) {
  // Normalized to [-1, 1] box matching favicon.svg's geometric M emblem
  const nx = (px - cx) / scale;
  const ny = (py - cy) / scale;
  const halfStroke = 0.16;
  const dLeft = distToSegment(nx, ny, -0.58, 0.56, -0.58, -0.56) - halfStroke;
  const dRight = distToSegment(nx, ny, 0.58, 0.56, 0.58, -0.56) - halfStroke;
  const dDiagL = distToSegment(nx, ny, -0.54, -0.46, 0.0, 0.24) - (halfStroke * 0.92);
  const dDiagR = distToSegment(nx, ny, 0.54, -0.46, 0.0, 0.24) - (halfStroke * 0.92);
  return Math.min(dLeft, dRight, dDiagL, dDiagR);
}

function renderBrandIcon(size, { maskable = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const cornerRadius = maskable ? 0 : size * 0.24;
  const emblemScale = maskable ? size * 0.31 : size * 0.42;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const t = clamp((x + y) / (size * 2));
      const bgR = lerp(22, 211, t);
      const bgG = lerp(60, 166, t);
      const bgB = lerp(53, 79, t);

      if (maskable) {
        // Full-bleed gradient background with subtle inner cosmic aura
        const distNorm = Math.hypot(x - cx, y - cy) / (size * 0.5);
        const aura = clamp(1 - distNorm * 0.9) * 0.16;
        rgba[idx] = Math.round(clamp(bgR * (0.85 + aura), 0, 255));
        rgba[idx + 1] = Math.round(clamp(bgG * (0.85 + aura), 0, 255));
        rgba[idx + 2] = Math.round(clamp(bgB * (0.85 + aura), 0, 255));
        rgba[idx + 3] = 255;
      } else {
        const sdRect = sdfRoundedRect(x + 0.5, y + 0.5, cx, cy, size / 2, size / 2, cornerRadius);
        const rectAlpha = clamp(0.5 - sdRect);
        if (rectAlpha > 0) {
          rgba[idx] = Math.round(bgR);
          rgba[idx + 1] = Math.round(bgG);
          rgba[idx + 2] = Math.round(bgB);
          rgba[idx + 3] = Math.round(rectAlpha * 255);
        }
      }

      // Subtle inner orbital ring
      const ringDist = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - emblemScale * 1.15);
      const ringAlpha = clamp(1 - ringDist / Math.max(1.2, size * 0.012)) * 0.22;
      if (ringAlpha > 0 && rgba[idx + 3] > 0) {
        blendPixel(rgba, idx, 247, 240, 218, ringAlpha);
      }

      // Crisp ivory monogram
      const sdM = drawMonogramM(x + 0.5, y + 0.5, cx, cy, emblemScale) * emblemScale;
      const mAlpha = clamp(0.5 - sdM);
      if (mAlpha > 0 && rgba[idx + 3] > 0) {
        blendPixel(rgba, idx, 247, 240, 218, mAlpha);
      }
    }
  }

  return encodePng(size, size, rgba);
}

function renderOgCard(width = 1200, height = 630) {
  const rgba = Buffer.alloc(width * height * 4);
  const emblemCx = 320;
  const emblemCy = 315;
  const emblemSize = 230;

  // Precompute deterministic starfield
  const stars = [];
  let seed = 4219;
  for (let i = 0; i < 90; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const sx = (seed % width);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const sy = (seed % height);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const sr = 1 + (seed % 3) * 0.7;
    stars.push({ sx, sy, sr });
  }

  // Musical rhythm waveform bars on right half
  const bars = [
    0.34, 0.58, 0.82, 0.66, 0.94, 0.72, 0.48, 0.88,
    0.62, 0.96, 0.76, 0.52, 0.84, 0.68, 0.42, 0.60,
  ];
  const barStartX = 560;
  const barStep = 34;
  const barWidth = 18;
  const barBaseY = 355;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const nx = x / width;
      const ny = y / height;

      // Deep cosmic navy gradient
      let r = lerp(2, 12, ny) + lerp(0, 14, nx);
      let g = lerp(6, 28, ny) + lerp(4, 18, nx);
      let b = lerp(23, 52, ny) + lerp(10, 26, nx);

      // Emerald nebula glow behind emblem
      const dGlow1 = Math.hypot((x - emblemCx) / 360, (y - emblemCy) / 280);
      const glow1 = Math.exp(-dGlow1 * dGlow1 * 2.2);
      r += glow1 * 24;
      g += glow1 * 96;
      b += glow1 * 88;

      // Warm gold nebula glow on right
      const dGlow2 = Math.hypot((x - 860) / 420, (y - 315) / 260);
      const glow2 = Math.exp(-dGlow2 * dGlow2 * 2.0);
      r += glow2 * 110;
      g += glow2 * 82;
      b += glow2 * 30;

      rgba[idx] = Math.min(255, Math.round(r));
      rgba[idx + 1] = Math.min(255, Math.round(g));
      rgba[idx + 2] = Math.min(255, Math.round(b));
      rgba[idx + 3] = 255;

      // Outer subtle border frame
      const sdBorder = Math.abs(sdfRoundedRect(x + 0.5, y + 0.5, width / 2, height / 2, width / 2 - 28, height / 2 - 28, 30));
      if (sdBorder < 1.5) {
        blendPixel(rgba, idx, 211, 166, 79, clamp(1.2 - sdBorder) * 0.35);
      }

      // Elliptical cosmic orbit rings around emblem
      const ox = (x - emblemCx) / 215;
      const oy = (y - emblemCy) / 145;
      const orbitDist = Math.abs(Math.hypot(ox, oy) - 1) * 170;
      if (orbitDist < 2.2) {
        blendPixel(rgba, idx, 186, 230, 253, clamp(1.6 - orbitDist) * 0.25);
      }

      // Emblem tile
      const sdTile = sdfRoundedRect(x + 0.5, y + 0.5, emblemCx, emblemCy, emblemSize / 2, emblemSize / 2, 54);
      const tileAlpha = clamp(0.5 - sdTile);
      if (tileAlpha > 0) {
        const gt = clamp(((x - (emblemCx - emblemSize / 2)) + (y - (emblemCy - emblemSize / 2))) / (emblemSize * 2));
        blendPixel(rgba, idx, lerp(22, 211, gt), lerp(60, 166, gt), lerp(53, 79, gt), tileAlpha);
        const sdM = drawMonogramM(x + 0.5, y + 0.5, emblemCx, emblemCy, emblemSize * 0.42) * (emblemSize * 0.42);
        const mAlpha = clamp(0.5 - sdM);
        if (mAlpha > 0) {
          blendPixel(rgba, idx, 247, 240, 218, mAlpha * tileAlpha);
        }
      }

      // Musical waveform bars on right
      const localBarIdx = Math.floor((x - barStartX) / barStep);
      if (localBarIdx >= 0 && localBarIdx < bars.length) {
        const barCenterX = barStartX + localBarIdx * barStep + barWidth / 2;
        const barHalfH = bars[localBarIdx] * 110;
        const sdBar = sdfRoundedRect(x + 0.5, y + 0.5, barCenterX, barBaseY - 40, barWidth / 2, barHalfH, 8);
        const barAlpha = clamp(0.5 - sdBar);
        if (barAlpha > 0) {
          const bt = localBarIdx / (bars.length - 1);
          blendPixel(rgba, idx, lerp(56, 232, bt), lerp(189, 188, bt), lerp(248, 102, bt), barAlpha * 0.9);
        }
      }

      // Accent pill bar beneath waveform
      const sdAccent = sdfRoundedRect(x + 0.5, y + 0.5, 830, 470, 270, 6, 6);
      const accentAlpha = clamp(0.5 - sdAccent);
      if (accentAlpha > 0) {
        blendPixel(rgba, idx, 247, 240, 218, accentAlpha * 0.45);
      }
    }
  }

  // Draw stars
  for (const { sx, sy, sr } of stars) {
    const rInt = Math.ceil(sr) + 1;
    for (let dy = -rInt; dy <= rInt; dy += 1) {
      const py = sy + dy;
      if (py < 0 || py >= height) continue;
      for (let dx = -rInt; dx <= rInt; dx += 1) {
        const px = sx + dx;
        if (px < 0 || px >= width) continue;
        const d = Math.hypot(dx, dy);
        const a = clamp(1 - d / sr) * 0.65;
        if (a > 0) {
          blendPixel(rgba, (py * width + px) * 4, 248, 250, 252, a);
        }
      }
    }
  }

  return encodePng(width, height, rgba);
}

writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), renderBrandIcon(180));
writeFileSync(path.join(publicDir, 'pwa-192x192.png'), renderBrandIcon(192));
writeFileSync(path.join(publicDir, 'pwa-512x512.png'), renderBrandIcon(512));
writeFileSync(path.join(publicDir, 'pwa-maskable-512x512.png'), renderBrandIcon(512, { maskable: true }));
writeFileSync(path.join(publicDir, 'og-image.png'), renderOgCard(1200, 630));

console.log('Generated PWA & OpenGraph PNG assets in public/.');
