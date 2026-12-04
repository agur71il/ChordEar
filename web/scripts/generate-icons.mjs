// Generates the PWA icons in web/public from a simple geometric design
// (dark background, orange sound-hole ring, teal strings). Pure Node – no deps.
// Usage: node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
const BG = [0x12, 0x12, 0x12]
const RING = [0xff, 0x9f, 0x1c]
const STRING = [0x2e, 0xc4, 0xb6]

// Geometry in unit coordinates (0..1). `scale` < 1 keeps content inside the maskable safe zone.
function shapes(scale) {
  const c = 0.5
  const strings = [-0.15, -0.05, 0.05, 0.15].map((dx) => c + dx * scale)
  return {
    c,
    r: 0.3 * scale,
    w: 0.07 * scale,
    strings,
    stringW: 0.024 * scale,
    top: c - 0.42 * scale,
    bottom: c + 0.42 * scale,
  }
}

function colorAt(x, y, s, rounded) {
  if (rounded) {
    // Rounded-square silhouette for the "any" purpose icons.
    const rr = 0.18
    const qx = Math.max(Math.abs(x - 0.5) - (0.5 - rr), 0)
    const qy = Math.max(Math.abs(y - 0.5) - (0.5 - rr), 0)
    if (Math.hypot(qx, qy) > rr) return null
  }
  if (y >= s.top && y <= s.bottom && s.strings.some((sx) => Math.abs(x - sx) <= s.stringW / 2)) return STRING
  if (Math.abs(Math.hypot(x - s.c, y - s.c) - s.r) <= s.w / 2) return RING
  return BG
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
  const s = shapes(scale)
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
          const col = colorAt((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, s, rounded)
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
  const s = shapes(1)
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')
  const u = (v) => +(v * 512).toFixed(2)
  const lines = s.strings.map((x) => `<line x1="${u(x)}" y1="${u(s.top)}" x2="${u(x)}" y2="${u(s.bottom)}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="${u(0.18)}" fill="${hex(BG)}"/>
<circle cx="256" cy="256" r="${u(s.r)}" fill="none" stroke="${hex(RING)}" stroke-width="${u(s.w)}"/>
<g stroke="${hex(STRING)}" stroke-width="${u(s.stringW)}">${lines}</g>
</svg>
`
}

const files = {
  'pwa-192x192.png': png(192, { scale: 1, rounded: true }),
  'pwa-512x512.png': png(512, { scale: 1, rounded: true }),
  'maskable-icon-512x512.png': png(512, { scale: 0.75, rounded: false }),
  'apple-touch-icon-180x180.png': png(180, { scale: 0.85, rounded: false }),
  'pwa-icon.svg': svg(),
}
for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(OUT, name), data)
  console.log(`wrote public/${name} (${data.length} bytes)`)
}
