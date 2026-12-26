'use strict';

/** 生成书籍封面 SVG：真实封面下载失败时的高级感兜底，以及示例藏书的本地封面。 */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < String(str).length; i += 1) {
    h ^= String(str).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const PALETTES = [
  { a: '#7f2d1f', b: '#3d1710', ink: '#f7e8cf', accent: '#e3a45c' },
  { a: '#1f4b43', b: '#0e2925', ink: '#f3ead6', accent: '#d9b36c' },
  { a: '#223a5e', b: '#0f1c33', ink: '#eef2f7', accent: '#e0a458' },
  { a: '#c47a3a', b: '#7c3f1f', ink: '#fff4e0', accent: '#2f1c12' },
  { a: '#4b3a63', b: '#241a33', ink: '#f6edf7', accent: '#e3b56b' },
  { a: '#5c6142', b: '#2c3120', ink: '#f8f1df', accent: '#e6c27a' },
  { a: '#8a3d4a', b: '#4a1e29', ink: '#fceef0', accent: '#efc27d' },
  { a: '#2e5c6e', b: '#16323f', ink: '#eef7fa', accent: '#f2c879' },
];

/** 将标题按视觉宽度拆成最多 3 行。 */
function wrapTitle(title, maxUnits = 9, maxLines = 3) {
  const text = String(title || '未命名').trim();
  if (!text) return ['未命名'];
  const lines = [];
  let cur = '';
  let units = 0;
  for (const ch of text) {
    const w = /[\u0000-\u00ff]/.test(ch) ? 0.55 : 1;
    if (units + w > maxUnits && cur) {
      lines.push(cur);
      cur = '';
      units = 0;
      if (lines.length === maxLines) break;
    }
    cur += ch;
    units += w;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < text.length) lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
  }
  return lines;
}

function titleBlock(title, x, y, size, fill, maxUnits, maxLines, anchor = 'start') {
  const lines = wrapTitle(title, maxUnits, maxLines);
  const lh = size * 1.16;
  return lines
    .map(
      (line, i) =>
        `<text x="${x}" y="${y + i * lh}" font-family="'Noto Serif SC','Source Han Serif SC','Songti SC','SimSun',serif" font-size="${size}" font-weight="700" fill="${fill}" text-anchor="${anchor}" letter-spacing="1">${esc(line)}</text>`
    )
    .join('');
}

function frame(inner, defs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600" role="img">
<defs>
  <linearGradient id="spine" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#000" stop-opacity=".34"/>
    <stop offset=".5" stop-color="#fff" stop-opacity=".08"/>
    <stop offset="1" stop-color="#000" stop-opacity=".16"/>
  </linearGradient>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".06"/></feComponentTransfer></filter>
  ${defs}
</defs>
${inner}
<rect width="400" height="600" filter="url(#grain)" opacity=".55"/>
<rect width="22" height="600" fill="url(#spine)"/>
<rect x="22" y="0" width="1.2" height="600" fill="#fff" opacity=".18"/>
<rect x="1.5" y="1.5" width="397" height="597" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="3"/>
</svg>`;
}

const DEMO_THEMES = {
  huozhe: {
    bg: ['#a33a25', '#5d1d13'],
    art: `<circle cx="292" cy="170" r="108" fill="#f1c27d" opacity=".92"/><path d="M60 470 C120 400 170 440 230 390 S340 370 390 410 L400 600 L0 600 Z" fill="#2c100b" opacity=".72"/><path d="M60 500 C130 455 190 480 250 440 S345 430 400 460" fill="none" stroke="#f1c27d" stroke-opacity=".45" stroke-width="3"/>`,
    ink: '#fbeed7',
    accent: '#f1c27d',
  },
  honglou: {
    bg: ['#24463c', '#0d211b'],
    art: `<circle cx="300" cy="150" r="86" fill="#e7c98b" opacity=".9"/><circle cx="330" cy="128" r="86" fill="#173229"/><g fill="none" stroke="#e7c98b" stroke-opacity=".5" stroke-width="2"><path d="M60 460 Q200 380 340 460"/><path d="M40 490 Q200 400 360 490"/></g><g fill="#b24a3a" opacity=".85"><circle cx="110" cy="430" r="9"/><circle cx="146" cy="408" r="6"/><circle cx="82" cy="404" r="5"/></g>`,
    ink: '#f6ecd4',
    accent: '#e7c98b',
  },
  santi: {
    bg: ['#172a4a', '#070f1e'],
    art: `<g fill="none" stroke="#f0c36a" stroke-width="2" opacity=".8"><ellipse cx="270" cy="190" rx="125" ry="46" transform="rotate(-22 270 190)"/><ellipse cx="270" cy="190" rx="92" ry="32" transform="rotate(28 270 190)"/><circle cx="270" cy="190" r="58"/></g><circle cx="270" cy="190" r="58" fill="#d85b3f"/><circle cx="250" cy="172" r="14" fill="#f4a261" opacity=".85"/><g fill="#fff" opacity=".8"><circle cx="70" cy="90" r="2"/><circle cx="130" cy="60" r="1.6"/><circle cx="350" cy="80" r="2.2"/><circle cx="320" cy="420" r="1.6"/><circle cx="60" cy="360" r="1.8"/><circle cx="368" cy="330" r="1.4"/></g>`,
    ink: '#f4f1e8',
    accent: '#f0c36a',
  },
  renleijianshi: {
    bg: ['#c98a4b', '#7a4425'],
    art: `<g fill="#3b1e10" opacity=".82"><path d="M255 430 q10 -95 34 -118 q14 -14 24 4 q6 -38 20 -36 q16 2 14 42 q22 -24 32 -6 q10 16 -8 44 q26 -8 28 8 q2 16 -30 34 q-18 40 -22 72 l-22 30 q-38 -18 -70 -74z"/></g><g stroke="#f4d7a6" stroke-width="1.5" opacity=".45" fill="none"><path d="M40 120 H360"/><path d="M40 140 H250"/><path d="M40 160 H300"/></g>`,
    ink: '#fff2dc',
    accent: '#f4d7a6',
  },
  xiaoluodewang: {
    bg: ['#3f6b4a', '#183122'],
    art: `<g stroke="#f1e4c3" stroke-width="1.6" fill="none" opacity=".75"><path d="M270 60 L270 390 M270 130 L340 190 M270 190 L200 250 M270 250 L340 310 M270 310 L215 360"/><path d="M210 130 L270 190 M340 130 L270 190 M200 190 L270 250 M340 250 L270 310 M215 250 L270 310"/></g><circle cx="270" cy="190" r="16" fill="#e8b05c"/><path d="M40 500 Q150 450 260 500 T400 480 L400 600 L0 600 Z" fill="#0f2117" opacity=".7"/>`,
    ink: '#fbf3df',
    accent: '#e8b05c',
  },
  shenduxuexi: {
    bg: ['#1d3350', '#0a1526'],
    art: `<g stroke="#8fc7e8" stroke-width="1.4" opacity=".6"><path d="M90 130 L170 90 L250 140 L330 100 M90 130 L140 220 L250 140 M140 220 L230 300 L330 100 M230 300 L310 370 L330 100 M140 220 L90 330 L230 300 M310 370 L230 300"/></g><g fill="#f2b35e"><circle cx="90" cy="130" r="7"/><circle cx="170" cy="90" r="6"/><circle cx="250" cy="140" r="9"/><circle cx="330" cy="100" r="6"/><circle cx="140" cy="220" r="7"/><circle cx="230" cy="300" r="8"/><circle cx="310" cy="370" r="6"/><circle cx="90" cy="330" r="6"/></g>`,
    ink: '#eef5fb',
    accent: '#8fc7e8',
  },
  weicheng: {
    bg: ['#506b7c', '#243642'],
    art: `<g fill="#1a2832" opacity=".8"><rect x="250" y="260" width="44" height="160"/><rect x="300" y="210" width="52" height="210"/><rect x="206" y="320" width="38" height="100"/></g><g fill="#f3cf8c" opacity=".85"><rect x="262" y="282" width="8" height="12"/><rect x="280" y="282" width="8" height="12"/><rect x="316" y="236" width="8" height="12"/><rect x="334" y="236" width="8" height="12"/><rect x="316" y="268" width="8" height="12"/></g><path d="M0 440 H400" stroke="#f3cf8c" stroke-width="2" opacity=".55"/><path d="M40 470 H360" stroke="#f3cf8c" stroke-width="1" opacity=".35"/>`,
    ink: '#f8f1e4',
    accent: '#f3cf8c',
  },
  xiaowangzi: {
    bg: ['#1b2d56', '#0a1230'],
    art: `<circle cx="285" cy="165" r="78" fill="#f0b45f"/><circle cx="312" cy="140" r="70" fill="#14224a"/><g fill="#f7e3a1"><circle cx="90" cy="90" r="2.2"/><circle cx="150" cy="60" r="1.6"/><circle cx="350" cy="280" r="2"/><circle cx="70" cy="240" r="1.8"/><circle cx="330" cy="70" r="1.6"/></g><g stroke="#f7e3a1" stroke-width="1.4" opacity=".7"><path d="M90 90 l10 -16 l10 16"/><path d="M150 60 l8 -13 l8 13"/></g><path d="M70 430 Q200 395 340 440" fill="none" stroke="#f0b45f" stroke-opacity=".45" stroke-width="3"/>`,
    ink: '#f8f0dd',
    accent: '#f0b45f',
  },
  chuangbiandexiaodoudou: {
    bg: ['#f0dfc2', '#d9b98a'],
    art: `<rect x="238" y="100" width="112" height="150" rx="6" fill="#fff8ea" stroke="#8f3c2c" stroke-width="6"/><path d="M294 100 V250 M238 175 H350" stroke="#8f3c2c" stroke-width="6"/><rect x="256" y="286" width="80" height="12" rx="4" fill="#8f3c2c" opacity=".75"/><circle cx="96" cy="400" r="34" fill="#c8553d" opacity=".9"/><path d="M40 470 Q170 430 360 470 L400 600 L0 600 Z" fill="#b8895a" opacity=".35"/>`,
    ink: '#3a2417',
    accent: '#8f3c2c',
  },
};

function demoCover(book) {
  const key = book.demo_key;
  const theme = DEMO_THEMES[key] || PALETTES[hash(book.title) % PALETTES.length];
  const bgA = theme.bg ? theme.bg[0] : theme.a;
  const bgB = theme.bg ? theme.bg[1] : theme.b;
  const ink = theme.ink || '#fff';
  const accent = theme.accent || '#e3b56b';
  const art = theme.art || '';
  const titleSize = String(book.title).length > 7 ? 46 : 58;
  const inner = `<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bgA}"/><stop offset="1" stop-color="${bgB}"/></linearGradient>
  </defs>
  <rect width="400" height="600" fill="url(#bg)"/>
  ${art}
  <rect x="38" y="48" width="52" height="3" fill="${accent}" opacity=".9"/>
  <text x="38" y="78" font-family="'Noto Sans SC','Microsoft YaHei',sans-serif" font-size="13" fill="${ink}" opacity=".78" letter-spacing="3">家藏书架 · 示例藏本</text>
  <g transform="translate(0, -20)">${titleBlock(book.title, 38, 395, titleSize, ink, 8, 2)}</g>
  <text x="38" y="548" font-family="'Noto Sans SC','Microsoft YaHei',sans-serif" font-size="19" fill="${accent}" letter-spacing="1">${esc(book.authors || '佚名')}</text>
  <text x="38" y="574" font-family="'Noto Sans SC','Microsoft YaHei',sans-serif" font-size="12" fill="${ink}" opacity=".72" letter-spacing="1">${esc(book.publisher || '')}${book.published_date ? ` · ${esc(String(book.published_date).slice(0, 4))}` : ''}</text>`;
  return frame(inner);
}

function fallbackCover(book) {
  const p = PALETTES[hash(`${book.title}|${book.authors}`) % PALETTES.length];
  const titleSize = String(book.title || '').length > 7 ? 42 : 52;
  const inner = `<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/></linearGradient>
  </defs>
  <rect width="400" height="600" fill="url(#bg)"/>
  <circle cx="330" cy="120" r="150" fill="${p.accent}" opacity=".13"/>
  <circle cx="80" cy="520" r="170" fill="${p.accent}" opacity=".09"/>
  <rect x="44" y="70" width="40" height="3" fill="${p.accent}"/>
  <text x="44" y="100" font-family="'Noto Sans SC','Microsoft YaHei',sans-serif" font-size="12" fill="${p.ink}" opacity=".72" letter-spacing="3">家藏书架</text>
  ${titleBlock(book.title || '未命名', 44, 350, titleSize, p.ink, 8, 3)}
  <text x="44" y="545" font-family="'Noto Sans SC','Microsoft YaHei',sans-serif" font-size="18" fill="${p.accent}">${esc(book.authors || '佚名')}</text>`;
  return frame(inner);
}

module.exports = { demoCover, fallbackCover, DEMO_THEMES };
