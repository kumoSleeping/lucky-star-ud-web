const { openSync } = require('fontkit')
function face(weight, subset = 'chinese-simplified') {
  const file = 'noto-sans-sc-' + subset + '-' + weight + '-normal.woff2'
  return openSync(require.resolve('@fontsource/noto-sans-sc/files/' + file))
}
const black = face(900)
const regular = face(400)
let heavy
const bold = () => (heavy ??= face(700))
const latin = face(900, 'latin')
const star = {
  id: 1,
  advanceWidth: 1000,
  bbox: { minX: 40, maxX: 960, minY: -60, maxY: 830 },
  path: {
    toSVG: () =>
      'M500 830L632 495L960 495L699 280L784-60L500 135L216-60L301 280L40 495L368 495Z M500 645L413 430L221 430L378 300L322 95L500 216L678 95L622 300L779 430L587 430Z',
  },
}
let brush
function calligraphy() {
  brush ??= openSync(
    require.resolve('@fontsource/ma-shan-zheng/files/ma-shan-zheng-chinese-simplified-400-normal.woff2'),
  )
  return brush
}
const pink = '#e60786'
const rounded = (n) => +n.toFixed(3)

// Anchor using the ink, not a font baseline. This also works for the small text
// strips where even a one-pixel change would spill into another tile.
function line(text, x, y, size, options = {}) {
  const {
    font = black,
    color = pink,
    left = false,
    maxWidth = Infinity,
    weight = 0,
    lean = 0,
    tracking = 0,
    stretch = 1,
  } = options
  if (!text) throw Error('Empty line')
  const glyphs = []
  let pos = 0
  for (const ch of text) {
    if (ch === ' ') {
      pos += 330
      continue
    }
    const cp = (ch === '·' ? '・' : ch).codePointAt(0)
    const face = font.hasGlyphForCodePoint(cp) ? font : latin
    const g = ch === '☆' ? star : face.glyphForCodePoint(cp)
    if (!g.id) throw Error(`Missing glyph ${ch} in ${font.postscriptName}`)
    const scale = 1000 / face.unitsPerEm
    const half = '·・'.includes(ch)
    const offset = pos - (half ? 245 : 0)
    glyphs.push({ g, offset, scale })
    pos += (half ? 510 : g.advanceWidth * scale) + tracking * 1000
  }
  const lo = Math.min(...glyphs.map(({ g, offset, scale }) => offset + g.bbox.minX * scale))
  const hi = Math.max(...glyphs.map(({ g, offset, scale }) => offset + g.bbox.maxX * scale))
  const top = Math.max(...glyphs.map(({ g, scale }) => g.bbox.maxY * scale))
  const bottom = Math.min(...glyphs.map(({ g, scale }) => g.bbox.minY * scale))
  const sx = Math.min((size / 1000) * stretch, maxWidth / (hi - lo + weight * 1000))
  const sy = size / 1000
  const anchor = left ? lo - weight * 500 : (lo + hi) / 2
  const tx = rounded(x - sx * anchor)
  const ty = rounded(y + (sy * (top + bottom)) / 2)
  const strokes = weight
    ? ` stroke="${color}" stroke-width="${rounded(weight * 1000)}" stroke-linejoin="round"`
    : ''
  let s = `<g fill="${color}"${strokes} transform="translate(${tx} ${ty}) scale(${+sx.toFixed(6)} ${-sy})">`
  for (const { g, offset, scale } of glyphs) {
    const skew = lean ? ` translate(${rounded(-lean * 380)} 0) matrix(1 0 ${lean} 1 0 0)` : ''
    const resize = scale === 1 ? '' : ` scale(${+scale.toFixed(6)})`
    const d = g.path
      .toSVG()
      .replace(/-?\d+\.\d+/g, (n) => Math.round(+n))
      .replace(/ -/g, '-')
    s += `<path transform="translate(${rounded(offset)} 0)${skew}${resize}" d="${d}"/>`
  }
  return s + '</g>'
}
const rect = (x, y, w, h, color) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`
module.exports = { line, bold, regular, calligraphy, pink, rect }
