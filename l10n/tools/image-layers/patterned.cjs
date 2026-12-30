const { line, calligraphy, bold } = require('./lettering.cjs')

// Match the edges of the pale ink at the boundaries of the erased strips.
// These paths only bridge gaps under the lettering, leaving the rest of the
// original watermarks and portraits on the source canvas.
const male = [
  [
    213,
    240,
    135,
    28,
    'M225 240H249Q245 259 237 268H213V259Q221 251 225 240Z M302 240H348V247L339 258L348 266V268H302Q319 255 328 244Q304 248 302 240Z',
  ],
  [
    192,
    347,
    179,
    25,
    'M192 347H227Q215 359 208 361Q225 364 232 347H256Q253 360 245 372H192V355L196 353L192 350Z M310 347H371V355L360 365L371 362V372H314Q310 364 310 347Z M330 355L333 367L337 367L337 362L346 358L337 355Z',
  ],
]
const rumble = [
  [
    156,
    41,
    257,
    26,
    'M160 41H182L174 62Q172 68 157 66Q155 63 160 41Z M258 41H305L280 48L280 67H260Z M394 41H413V67H396Z',
  ],
  [126, 145, 325, 27, 'M403 145H412Q406 149 403 145Z'],
  [
    164,
    250,
    245,
    27,
    'M183 277Q182 263 204 277Z M218 277L220 274L233 277Z M280 250H304V260L348 250H363Q365 270 352 277H282Z',
  ],
  [242, 356, 88, 25, ''],
]
function patterned(asset, name, clear) {
  const isBrush = name === 'cast8'
  const rows = isBrush ? male : rumble
  const font = isBrush ? calligraphy() : bold()
  const color = isBrush ? '#1818b6' : '#920e84'
  const offsets = isBrush ? [254, 359.5] : [54, 158.5, 263.5, 368]
  const labels = asset.zh_copy.slice(isBrush ? 2 : 0, 4)
  return rows
    .map(([x, y, w, h, d], i) => {
      clear(x, y, w, h)
      const repair = d ? `<path fill-rule="evenodd" d="${d}" fill="#efeea3"/>` : ''
      const label = line(labels[i], isBrush ? 281 : 286.5, offsets[i], isBrush ? 30 : 28, {
        font,
        color,
        tracking: isBrush ? 0.07 : 0.18,
        weight: isBrush ? 0.028 : 0,
        maxWidth: 314,
      })
      return repair + label
    })
    .join('')
}

module.exports = { patterned }
