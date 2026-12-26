'use strict';

/** 生成应用图标：build/icon.png (512) 与多尺寸 build/icon.ico（内嵌 PNG）。 */

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const OUT = path.join(__dirname, '..', 'build');
fs.mkdirSync(OUT, { recursive: true });

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2d5449"/><stop offset=".55" stop-color="#1c3b33"/><stop offset="1" stop-color="#112720"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3cf8a"/><stop offset="1" stop-color="#c68a3c"/>
    </linearGradient>
    <linearGradient id="clay" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#c9633f"/><stop offset="1" stop-color="#8f3a22"/>
    </linearGradient>
    <linearGradient id="cream" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fbf2dd"/><stop offset="1" stop-color="#e8d5b0"/>
    </linearGradient>
    <linearGradient id="teal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3f7d6c"/><stop offset="1" stop-color="#244f43"/>
    </linearGradient>
    <radialGradient id="glow" cx=".78" cy=".18" r=".55">
      <stop offset="0" stop-color="#f3cf8a" stop-opacity=".32"/><stop offset="1" stop-color="#f3cf8a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="14" y="14" width="484" height="484" rx="112" fill="url(#bg)"/>
  <rect x="14" y="14" width="484" height="484" rx="112" fill="url(#glow)"/>
  <rect x="26" y="26" width="460" height="460" rx="102" fill="none" stroke="#f3cf8a" stroke-opacity=".28" stroke-width="4"/>
  <circle cx="374" cy="152" r="62" fill="url(#gold)"/>
  <circle cx="374" cy="152" r="62" fill="none" stroke="#fff4d8" stroke-opacity=".35" stroke-width="3"/>
  <rect x="86" y="374" width="340" height="20" rx="10" fill="url(#gold)"/>
  <rect x="100" y="394" width="312" height="8" rx="4" fill="#0b1a15" opacity=".35"/>
  <!-- 书 1 -->
  <rect x="118" y="222" width="66" height="154" rx="7" fill="url(#clay)"/>
  <rect x="118" y="222" width="66" height="154" rx="7" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="3"/>
  <rect x="132" y="240" width="38" height="8" rx="4" fill="#f3cf8a" opacity=".9"/>
  <rect x="132" y="300" width="38" height="44" rx="4" fill="#f7ead2" opacity=".22"/>
  <!-- 书 2 -->
  <rect x="194" y="174" width="82" height="202" rx="8" fill="url(#cream)"/>
  <rect x="194" y="174" width="82" height="202" rx="8" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="3"/>
  <rect x="194" y="174" width="82" height="24" rx="8" fill="#d6a552"/>
  <rect x="210" y="238" width="50" height="76" rx="5" fill="#1f3a33"/>
  <rect x="222" y="256" width="26" height="5" rx="2.5" fill="#f3cf8a"/>
  <rect x="222" y="272" width="26" height="5" rx="2.5" fill="#f3cf8a" opacity=".7"/>
  <rect x="222" y="288" width="18" height="5" rx="2.5" fill="#f3cf8a" opacity=".5"/>
  <!-- 书 3 -->
  <rect x="286" y="244" width="62" height="132" rx="7" fill="url(#teal)"/>
  <rect x="286" y="244" width="62" height="132" rx="7" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="3"/>
  <rect x="300" y="262" width="34" height="8" rx="4" fill="#f3cf8a" opacity=".9"/>
  <rect x="300" y="320" width="34" height="30" rx="4" fill="#f7ead2" opacity=".2"/>
  <!-- 小盆栽 -->
  <g transform="translate(376 302)">
    <path d="M28 72 C10 52 8 34 18 28 C28 34 32 52 28 72Z" fill="#7fa98a"/>
    <path d="M28 72 C46 50 48 32 38 26 C28 34 24 52 28 72Z" fill="#96b99b"/>
    <path d="M28 72 C20 48 24 22 30 12 C38 26 38 52 28 72Z" fill="#6c9979"/>
    <path d="M12 70 H46 L41 96 H17 Z" fill="url(#gold)"/>
  </g>
</svg>`;

async function main() {
  const svgBuf = Buffer.from(SVG, 'utf8');
  fs.writeFileSync(path.join(OUT, 'icon.svg'), svgBuf);
  await sharp(svgBuf).resize(512, 512).png().toFile(path.join(OUT, 'icon.png'));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const s of sizes) {
    pngs.push(await sharp(svgBuf).resize(s, s).png().toBuffer());
  }
  const count = sizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const entries = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  sizes.forEach((s, i) => {
    const base = i * 16;
    entries.writeUInt8(s >= 256 ? 0 : s, base);
    entries.writeUInt8(s >= 256 ? 0 : s, base + 1);
    entries.writeUInt8(0, base + 2);
    entries.writeUInt8(0, base + 3);
    entries.writeUInt16LE(1, base + 4);
    entries.writeUInt16LE(32, base + 6);
    entries.writeUInt32LE(pngs[i].length, base + 8);
    entries.writeUInt32LE(offset, base + 12);
    offset += pngs[i].length;
  });
  fs.writeFileSync(path.join(OUT, 'icon.ico'), Buffer.concat([header, entries, ...pngs]));
  console.log('[icons] build/icon.ico, build/icon.png, build/icon.svg written');
}

main().catch((err) => { console.error(err); process.exit(1); });
