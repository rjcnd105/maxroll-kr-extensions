import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve('public/icons');
const SIZES = [16, 48, 128];

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter None
    rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blendOver(dst, src) {
  const sa = src[3];
  if (sa <= 0) return dst;
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function sdDiamond(px, py, rx, ry) {
  return Math.abs(px) / rx + Math.abs(py) / ry - 1;
}

function samplePixel(u, v, size) {
  // Normalized coordinates [-1, 1]
  const x = u * 2 - 1;
  const y = v * 2 - 1;

  // Rounded obsidian square background
  const boxDist = sdRoundedBox(x, y, 0.92, 0.92, 0.24);
  if (boxDist > 0) return [0, 0, 0, 0];

  // Dark obsidian radial + vertical gradient
  const r2 = x * x + y * y;
  const bgT = clamp((y + 1) * 0.5, 0, 1);
  const glow = Math.max(0, 1 - r2 * 0.85);
  let col = [
    lerp(28, 13, bgT) + glow * 16,
    lerp(27, 14, bgT) + glow * 12,
    lerp(34, 19, bgT) + glow * 8,
    1,
  ];

  // Antique gold inner border
  const borderWidth = size <= 16 ? 0.14 : 0.085;
  if (boxDist > -borderWidth) {
    const goldT = clamp((x + y + 2) * 0.25, 0, 1);
    const gold = [
      lerp(236, 174, goldT),
      lerp(196, 128, goldT),
      lerp(112, 56, goldT),
      1,
    ];
    col = blendOver(col, gold);
  }

  // Subtle dark inner trim line (for >= 48)
  if (size >= 48 && boxDist <= -borderWidth && boxDist > -(borderWidth + 0.035)) {
    col = blendOver(col, [10, 9, 12, 0.85]);
  }

  // PoE2-inspired central diamond crest (shifted slightly up when KR bar is shown)
  const cy = size >= 48 ? -0.07 : 0.0;
  const dx = x;
  const dy = y - cy;

  const outerRx = size <= 16 ? 0.58 : 0.56;
  const outerRy = size <= 16 ? 0.66 : 0.62;
  const dOuter = sdDiamond(dx, dy, outerRx, outerRy);

  if (dOuter <= 0) {
    // Beveled gold frame on diamond
    const facet = (dx < 0 ? 0.15 : -0.1) + (dy < 0 ? 0.2 : -0.15);
    const goldFrame = [
      clamp(215 + facet * 90, 0, 255),
      clamp(168 + facet * 80, 0, 255),
      clamp(82 + facet * 50, 0, 255),
      1,
    ];
    col = blendOver(col, goldFrame);

    // Inner obsidian recess
    const dRecess = sdDiamond(dx, dy, outerRx * 0.76, outerRy * 0.76);
    if (dRecess <= 0) {
      col = blendOver(col, [22, 16, 20, 1]);
    }

    // Crimson/ruby core gem
    const dGem = sdDiamond(dx, dy, outerRx * 0.58, outerRy * 0.58);
    if (dGem <= 0) {
      const gemLight = clamp(1 - Math.hypot(dx + 0.12, dy + 0.14) * 1.9, 0, 1);
      const gemCol = [
        lerp(148, 245, gemLight),
        lerp(24, 92, gemLight),
        lerp(32, 74, gemLight),
        1,
      ];
      col = blendOver(col, gemCol);

      // Specular diamond facet highlight (upper-left quadrant)
      if (dx < 0.04 && dy < 0.02 && dGem < -0.18) {
        col = blendOver(col, [255, 224, 180, 0.42]);
      }
    }
  }

  // Horizontal golden crossbar tips (classic ARPG emblem detail)
  if (Math.abs(dy) < (size <= 16 ? 0.09 : 0.055) && Math.abs(dx) > outerRx * 0.65 && Math.abs(dx) < 0.76) {
    col = blendOver(col, [222, 178, 92, 0.92]);
  }

  // KR accent emblem at bottom-right (clean Taegeuk-inspired / Hangul accent pill on 48 & 128)
  if (size >= 48) {
    const px = x - 0.44;
    const py = y - 0.56;
    const pill = sdRoundedBox(px, py, 0.34, 0.19, 0.09);
    if (pill <= 0) {
      col = blendOver(col, [18, 20, 28, 0.96]);
      if (pill > -0.035) {
        col = blendOver(col, [216, 172, 86, 1]);
      } else {
        // Minimal crisp geometric "한" / KR monogram bars in bright ivory-gold
        // Left: 'K' strokes; Right: 'R' strokes inside [-0.26..0.26] x [-0.11..0.11]
        const lx = px;
        const ly = py;
        const stroke = 0.034;
        const inVert = (cx, y0, y1) => Math.abs(lx - cx) <= stroke * 0.7 && ly >= y0 && ly <= y1;
        const inHoriz = (cy0, x0, x1) => Math.abs(ly - cy0) <= stroke * 0.65 && lx >= x0 && lx <= x1;
        // K: x in [-0.22, -0.04], y in [-0.10, 0.10]
        const inK =
          inVert(-0.2, -0.1, 0.1) ||
          (lx >= -0.2 && lx <= -0.05 && Math.abs(ly + (lx + 0.18) * 0.75) <= stroke * 0.72 && ly <= 0.01) ||
          (lx >= -0.2 && lx <= -0.05 && Math.abs(ly - (lx + 0.18) * 0.75) <= stroke * 0.72 && ly >= -0.01);
        // R: x in [0.04, 0.22], y in [-0.10, 0.10]
        const inR =
          inVert(0.06, -0.1, 0.1) ||
          inHoriz(-0.085, 0.06, 0.18) ||
          inHoriz(0.0, 0.06, 0.18) ||
          inVert(0.18, -0.085, 0.0) ||
          (lx >= 0.1 && lx <= 0.21 && ly >= 0.0 && Math.abs(ly - (lx - 0.1)) <= stroke * 0.75);
        if (inK || inR) {
          col = blendOver(col, [248, 232, 192, 1]);
        }
      }
    }
  } else {
    // 16x16 subtle crimson-gold corner accent pixel for instant KR identity
    const dot = Math.hypot(x - 0.56, y - 0.56);
    if (dot < 0.22) {
      col = blendOver(col, [238, 198, 108, 1]);
    }
  }

  return col;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 4; // 4x4 supersampling
  const invSamples = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const px = samplePixel(u, v, size);
          r += px[0] * px[3];
          g += px[1] * px[3];
          b += px[2] * px[3];
          a += px[3];
        }
      }
      const outA = a * invSamples;
      const off = (y * size + x) * 4;
      if (outA > 0) {
        rgba[off] = Math.round(clamp(r / a, 0, 255));
        rgba[off + 1] = Math.round(clamp(g / a, 0, 255));
        rgba[off + 2] = Math.round(clamp(b / a, 0, 255));
        rgba[off + 3] = Math.round(clamp(outA * 255, 0, 255));
      }
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const size of SIZES) {
  const png = renderIcon(size);
  const target = path.join(OUT_DIR, `icon-${size}.png`);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, png);
  fs.renameSync(tmp, target);
  console.log(`Generated ${path.relative(process.cwd(), target)} (${png.length} bytes, ${size}x${size})`);
}
