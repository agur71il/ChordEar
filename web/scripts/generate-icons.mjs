// Generates the PWA icons in web/public from a simple geometric design
// (dark background, orange guitar pick, chord diagram). Pure Node – no deps.
// Usage: node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
const BG = [0x12, 0x12, 0x12]
const PICK = [0xff, 0x9f, 0x1c]
const curves = [
  [[0.5, 0.18], [0.20, 0.18], [0.13, 0.24], [0.16, 0.40]],
  [[0.16, 0.40], [0.20, 0.57], [0.40, 0.82], [0.5, 0.82]],
  [[0.5, 0.82], [0.60, 0.82], [0.80, 0.57], [0.84, 0.40]],
  [[0.84, 0.40], [0.87, 0.24], [0.80, 0.18], [0.5, 0.18]],
]
const outline = curves.flatMap(([a, b, c, d]) =>
  Array.from({ length: 24 }, (_, i) => {
    const t = i / 24
    const u = 1 - t
    return [0, 1].map((axis) =>
      u ** 3 * a[axis] + 3 * u ** 2 * t * b[axis] + 3 * u * t ** 2 * c[axis] + t ** 3 * d[axis],
    )
  }),
)
const strings = [0.36, 0.5, 0.64]
const frets = [0.41, 0.56]
const dots = [[0.5, 0.48], [0.64, 0.63]]
const strokeWidth = 0.032

function insidePick(x, y) {
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, ay] = outline[i]
    const [bx, by] = outline[j]
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside
  }
  return inside
}

function colorAt(x, y, scale, rounded) {
  if (rounded) {
    // Rounded-square silhouette for the "any" purpose icons.
    const rr = 0.18
    const qx = Math.max(Math.abs(x - 0.5) - (0.5 - rr), 0)
    const qy = Math.max(Math.abs(y - 0.5) - (0.5 - rr), 0)
    if (Math.hypot(qx, qy) > rr) return null
  }
  x = (x - 0.5) / scale + 0.5
  y = (y - 0.5) / scale + 0.5
  if (x < 0.13 || x > 0.87 || y < 0.18 || y > 0.82 || !insidePick(x, y)) return BG
  const onString = strings.some((sx) =>
    Math.hypot(x - sx, y - Math.max(0.31, Math.min(0.68, y))) <= strokeWidth / 2,
  )
  const onFret = frets.some((fy) =>
    Math.hypot(x - Math.max(0.30, Math.min(0.70, x)), y - fy) <= strokeWidth / 2,
  )
  if (onString || onFret || dots.some(([dx, dy]) => Math.hypot(x - dx, y - dy) <= 0.04)) return BG
  return PICK
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, { scale, rounded }) {
  const SS = 4 // supersampling for anti-aliasing
  const stride = size * 4 + 1
  const raw = Buffer.alloc(size * stride) // filter byte 0 (None) per row
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let hits = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const col = colorAt((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, scale, rounded)
          if (!col) continue
          r += col[0]
          g += col[1]
          b += col[2]
          hits++
        }
      }
      const i = py * stride + 1 + px * 4
      const div = hits || 1
      raw[i] = Math.round(r / div)
      raw[i + 1] = Math.round(g / div)
      raw[i + 2] = Math.round(b / div)
      raw[i + 3] = Math.round((hits / (SS * SS)) * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function svg() {
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')
  const u = (v) => +(v * 512).toFixed(2)
  const point = ([x, y]) => `${u(x)} ${u(y)}`
  const path = `M${point(curves[0][0])}` + curves.map(([, ...points]) => `C${points.map(point).join(' ')}`).join('') + 'Z'
  const lines = strings.map((x) => `<line x1="${u(x)}" y1="${u(0.31)}" x2="${u(x)}" y2="${u(0.68)}"/>`).join('')
    + frets.map((y) => `<line x1="${u(0.30)}" y1="${u(y)}" x2="${u(0.70)}" y2="${u(y)}"/>`).join('')
  const fingers = dots.map(([x, y]) => `<circle cx="${u(x)}" cy="${u(y)}" r="${u(0.04)}" fill="${hex(BG)}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="${u(0.18)}" fill="${hex(BG)}"/>
<path d="${path}" fill="${hex(PICK)}"/>
<g stroke="${hex(BG)}" stroke-width="${u(strokeWidth)}" stroke-linecap="round">${lines}</g>
${fingers}
</svg>
`
}

const files = {
  'pwa-192x192.png': png(192, { scale: 1, rounded: true }),
  'pwa-512x512.png': png(512, { scale: 1, rounded: true }),
  'maskable-icon-512x512.png': png(512, { scale: 0.75, rounded: false }),
  'apple-touch-icon-180x180.png': png(180, { scale: 0.85, rounded: false }),
  'pwa-icon.svg': svg(),
  'favicon.svg': svg(),
}
for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(OUT, name), data)
  console.log(`wrote public/${name} (${data.length} bytes)`)
}
