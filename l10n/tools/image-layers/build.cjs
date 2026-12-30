const fs = require('node:fs')
const path = require('node:path')
const source = require('../../image_l10n_manifest.json')
const { patterned } = require('./patterned.cjs')
const { line } = require('./lettering.cjs')
const { bubble, nameplate, tiles, credits, title, sisters } = require('./art.cjs')
const dest = path.join(__dirname, '../../assets/zh-CN')
const entries = {}

function castCard(asset, name, clear) {
  if (name === 'cast8' || name === 'cast9') return patterned(asset, name, clear)
  const ys = name === 'cast7' ? [72.5, 156, 198, 323.5] : [72.5, 198, 323.5, 363.5]
  return asset.zh_copy
    .map((label, i) => {
      if (label === asset.jp_text[i]) return ''
      const x = name === 'cast4' && i === 3 ? 459.5 : 266
      const y = ys[i]
      clear(124, Math.floor(y - 15), 380, 30)
      return line(label, x, y, 23.2, { lean: 0.045, weight: 0.003, tracking: 0.018 })
    })
    .join('')
}

function mainCast(asset, i, clear) {
  const label = asset.zh_copy[i].split(' / ')[0]
  const jp = asset.jp_text[i].split(' / ')[0]
  const prefix = jp.split(' ')[0] + ' '
  const keep = label.startsWith(prefix)
  const x = keep ? 55 + 48 * (prefix.length - 1) : 38
  clear(x - 3, 65, 340 - x, 54)
  return line(keep ? label.slice(prefix.length) : label, x, 91.5, 46.4, {
    left: true,
    weight: 0.005,
    lean: 0.033,
    tracking: 0.058,
    maxWidth: 300,
  })
}

function draw(asset, i, name, clear) {
  const copy = asset.zh_copy
  switch (asset.type) {
    case 'logo_banner':
      return title(copy[1])
    case 'ending_card':
      return line(copy[2], 314, 338, 17, { lean: 0.17 })
    case 'event_cg_bubble':
      return bubble(copy)
    case 'vertical_logo':
      return nameplate(copy[0])
    case 'system_tileset_menu':
      return tiles(copy, name === 'TileEX')
    case 'animation_sheet':
      if (name !== 'lsudsist') throw Error(`Missing artwork for ${name}`)
      return sisters(copy[0], clear)
    case 'ending_credits':
      return credits(copy)
    case 'cast_card_main7':
      return mainCast(asset, i, clear)
    case 'cast_card':
      return name === 'cast1'
        ? line(copy[1], 271.5, 233, 21.5, { lean: 0.09, tracking: 0.14 })
        : castCard(asset, name, clear)
    default:
      throw Error(`Missing artwork for ${name}`)
  }
}

function write(file, content) {
  const target = path.join(dest, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content + '\n')
}

for (const asset of source.assets) {
  if (asset.action === 'keep_original' || !['reviewed', 'locked'].includes(asset.copy_status)) continue
  const [w, h] = asset.size
  asset.paths.forEach((src, i) => {
    const assetPath = src.replace(/\.png$/, '')
    const eraseRects = []
    const clear = (x, y, width, height) => eraseRects.push({ x, y, width, height })
    const body = draw(asset, i, path.basename(assetPath), clear)
    if (!body) return
    // The engine may try *.overlay.svg without a manifest. A layer that
    // requires erasure must never be applied by that fallback.
    const file = assetPath + (eraseRects.length ? '.layer.svg' : '.overlay.svg')
    const entry = { assetPath, mode: 'overlay', file }
    if (eraseRects.length) entry.eraseRects = eraseRects
    entries[assetPath] = entry
    write(
      file,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${body}\n</svg>`,
    )
  })
}
write('manifest.json', JSON.stringify({ version: source.version, locale: 'zh-CN', entries }, null, 2))
console.log(`Wrote ${Object.keys(entries).length} image layers to ${dest}`)
