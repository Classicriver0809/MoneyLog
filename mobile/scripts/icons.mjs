import { Resvg } from '@resvg/resvg-js'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const source = readFileSync(new URL('mark.svg', import.meta.url), 'utf8')
const inner = source.slice(source.indexOf('>') + 1, source.lastIndexOf('</svg>'))
const renders = new Map()
export function art(width, height, scale = 1) {
  const key = [width, height, scale].join(':')
  if (!renders.has(key)) {
    const size = Math.min(width, height) * scale
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect width="${width}" height="${height}" fill="#123f48"/>
      <g transform="translate(${(width - size) / 2} ${(height - size) / 2}) scale(${size / 256})">${inner}</g>
    </svg>`
    renders.set(key, new Resvg(svg).render().asPng())
  }
  return renders.get(key)
}

export function icons(platform) {
  const base = platform === 'ios' ? 'ios/App/App/Assets.xcassets' : 'android/app/src/main/res'
  let count = 0
  for (const name of readdirSync(base, { recursive: true })) {
    if (!/(?:^|\/)(?:ic_launcher[a-z_]*|AppIcon[^/]*|splash[^/]*)\.png$/i.test(name)) continue
    const file = join(base, name)
    const src = readFileSync(file)
    const isSplash = /splash/i.test(name)
    const scale = isSplash ? (platform === 'ios' ? 0.105 : 0.26) : /foreground/.test(name) ? 0.66 : 0.94
    writeFileSync(file, art(src.readUInt32BE(16), src.readUInt32BE(20), scale))
    count++
  }
  if (!count) throw new Error('Expected native template icons')
}
