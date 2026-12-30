const { line, regular, pink, rect } = require('./lettering.cjs')

function bubble([right, left]) {
  // The two columns share a centerline. Leave the original brackets intact.
  const bg = '#fafafa'
  const ink = { font: regular, color: '#1e1b1b', weight: 0.013, maxWidth: 19.8 }
  function column(text, x) {
    const chars = [...text]
    const step = 84 / chars.length
    return chars
      .map((ch, i) => line(ch, x, 19.5 + step * (i + 0.5), Math.min(20.6, step - 0.4), ink))
      .join('')
  }
  return (
    rect(340, 19, 21, 85, bg) +
    rect(302, 8, 22, 106, bg) +
    column(right.replace(/^（|）$/g, ''), 350.5) +
    column(left, 313)
  )
}

// Round caps, black keyline and charcoal border. Keep the tiny star between the
// two sections of the original card. Each layer is painted in a single pass.
function nameplate(text) {
  const paths = {
    幸: 'M224 46Q250 45 277 46M250 40V55M215 58H285M230 61L236 70M270 61L264 70M219 73H281M221 88H279M250 74V103',
    运: 'M239 124H279M235 140H284M252 141Q248 153 238 162Q234 167 243 166L277 162M271 152L283 168M217 120L226 129M214 146H224V174M214 184L224 174Q231 184 249 183L285 182',
    色: 'M234 233L214 248M230 236H266L252 250M221 253H279V270H221M249 254V270M221 254V288Q221 295 231 295H277Q285 295 285 284',
    狼: 'M214 314Q231 328 232 349V368Q232 378 217 375M233 312L213 333M230 344L213 361M259 311L265 317M245 323H282V345H245M246 334H282M245 323V376L257 370M261 346Q264 364 285 375M282 352L270 360',
    星: 'M220 278V243Q220 237 228 237H273Q281 237 281 245V274Q281 281 275 281H221M222 259H279M225 299Q222 312 214 322M224 309H286M251 298V368M220 338H282M215 368H287',
  }
  const [upper, lower] = text.split('☆')
  function ink(s, wide) {
    const d = [...s]
      .map((ch) => {
        if (!paths[ch]) throw Error(`Design the new character ${ch} for this logo`)
        return paths[ch]
      })
      .join('')
    return ['#100f10', '#272527', '#100f10', pink]
      .map((color, i) => {
        const weight = [23, 20.2, 12.5, 10][i] + wide
        return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/>`
      })
      .join('')
  }
  return (
    rect(201, 28, 99, 168, 'white') +
    rect(201, 222, 99, 169, 'white') +
    ink(upper, 0) +
    ink(lower, lower.length === 1 ? 3 : -1.75)
  )
}

function tiles(copy, extra) {
  // Leave the original surnames, arrows, stars and gauges in place.
  const prefixes = ['', '泉', '柊', '柊', '高良', '岩崎', '小早川', '', '']
  const start = [132, 160, 162, 162, 192, 189, 219, 132, 132]
  const ends = [282, 249, 251, 252, 281, 280, 309, 192, 247]
  const mid = [17, 48.5, 80.5, 112.5, 144, 175.5, 207.5, 240.5, 400]
  return copy
    .slice(0, extra ? 8 : 9)
    .map((label, i) => {
      if (!label.startsWith(prefixes[i])) throw Error(`Check original surname for ${label}`)
      const text = label.slice(prefixes[i].length).split('（')[0]
      const x = start[i]
      const color = extra ? '#fff' : i === 8 ? '#d5ffd7' : i === 7 ? '#b2c2ff' : '#ffffcd'
      return (
        rect(x, i === 8 ? 384 : 32 * i, ends[i] - x, 32, 'black') +
        line(text, x + 1, mid[i], 28.8, {
          left: true,
          weight: 0.002,
          color,
          maxWidth: ends[i] - x - 1,
          tracking: 0.045,
        })
      )
    })
    .join('')
}

function credits(copy) {
  const [work, by, scripts, music, ref, thanks] = copy.map((row) => row.split(/ *\/ */))
  const bg = '#fffd56'
  const rows = []
  function row(text, y, size = 14.4, width = 264) {
    rows.push(rect(10, y - 1, 270, Math.ceil(size) + 4, bg))
    rows.push(line(text, 145.5, y + size / 2, size, { weight: 0, maxWidth: width, lean: 0.045 }))
  }
  row(work.slice(0, 2).join(' / '), 157, 18.2)
  row(work[2], 188, 18.2)
  rows.push(rect(96, 470, 40, 20, bg), line(by[1], 116, 480, 18.2, { weight: 0, lean: 0.04 }))
  row(scripts[0], 628, 17.2)
  // Keep the original script names, URLs, video IDs and OP/ED labels.
  for (const [x, y] of [
    [195, 691],
    [238, 785],
    [195, 879],
  ])
    rows.push(rect(x, y - 1, 22, 20, bg))
  row(music[0], 1036, 18.2)
  const trackRows = [1099, 1172, 1245, 1318]
  trackRows.forEach((y, i) => row(music[i + 1].replace(/ sm\d+$/, ''), y))
  row(music[5].replace(/^OP/, '') + ' / ' + music[6], 1416)
  row(music[7].replace(/^ED/, '') + ' / ' + music[8], 1489)
  row(ref[0], 1660, 18.2)
  const splitAt = ref[1].indexOf('，') + 1
  if (!splitAt) throw Error('Choose a line break for the reference title')
  row(ref[1].slice(0, splitAt), 1723)
  row(ref[1].slice(splitAt), 1754)
  const cut = thanks[1].indexOf('」') + 1
  row(thanks[1].slice(0, cut), 2040)
  row(thanks[1].slice(cut), 2065)
  row(thanks[2], 2113)
  return rows.join('')
}

// Recreate the soft teal light and glint across the 14px caption strip.
function title(label) {
  const letters = line(label, 260, 153, 12.2, { color: '#e0ffff', tracking: 1.45, stretch: 1.27 })
  return `<defs>
    <linearGradient id="strip">
      <stop stop-color="#247d80"/><stop offset=".31" stop-color="#299991"/>
      <stop offset=".56" stop-color="#419b9d"/><stop offset=".86" stop-color="#37717b"/>
      <stop offset="1" stop-color="#2b595d"/>
    </linearGradient>
    <linearGradient id="rim" x2="0" y2="1">
      <stop stop-color="#8c9d89" stop-opacity=".8"/>
      <stop offset=".17" stop-color="#24533f" stop-opacity=".24"/>
      <stop offset=".38" stop-color="#254951" stop-opacity="0"/>
      <stop offset=".68" stop-color="#326257" stop-opacity="0"/>
      <stop offset=".85" stop-color="#9f937b" stop-opacity=".23"/>
      <stop offset="1" stop-color="#b6b192" stop-opacity=".61"/>
    </linearGradient>
    <filter id="halo" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="1.7"/></filter>
    <filter id="soft" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation=".4"/></filter>
    <g id="caption">${letters}</g>
    <clipPath id="area"><rect x="146" y="146" width="227" height="14"/></clipPath>
  </defs>
  <g clip-path="url(#area)">
    ${rect(146, 146, 227, 14, 'url(#strip)')}${rect(146, 146, 227, 14, 'url(#rim)')}
    <use href="#caption" filter="url(#halo)"/><use href="#caption" filter="url(#soft)"/>
  </g>`
}

function sisters(label, clear) {
  clear(640, 75, 282, 43)
  return line(label, 780.5, 96.5, 41, { color: '#ddb6ff', lean: 0.088, tracking: 0.24, stretch: 1.22 })
}

module.exports = { bubble, nameplate, tiles, credits, title, sisters }
