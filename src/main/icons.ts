import type { ProjectIcons } from '../shared/project'

function pngPath(source: unknown) {
  if (typeof source !== 'string' || !source.startsWith('res://') || !/\.png$/i.test(source)) return
  const name = source.slice(6)
  // Godot paths use forward slashes. Reject drive letters, alternate streams and dot segments.
  if (name.split('/').some(part => !part || /[\\:\x00-\x1f?#%]|[. ]$/.test(part))) return
  return name
}

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
async function readPng(name: string, read: (name: string) => Promise<Buffer>) {
  const bytes = await read(name)
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!width || !height || width > 8192 || height > 8192 || width * height > 4096 * 1024) return
  return { width, height, src: 'data:image/png;base64,' + bytes.toString('base64') }
}

export async function loadIcons(icons: Map<string, unknown>, read: (name: string) => Promise<Buffer>) {
  const sheets = new Map<string, ReturnType<typeof readPng>>()
  const result: ProjectIcons = {}
  for (const [id, icon] of icons) {
    if (!icon || typeof icon !== 'object' || !('source' in icon)) continue
    const name = pngPath(icon.source)
    if (!name) continue
    if (!sheets.has(name)) sheets.set(name, readPng(name, read).catch(() => undefined))
    const image = await sheets.get(name)
    if (!image) continue
    const region = 'region' in icon ? icon.region : [0, 0, image.width, image.height]
    if (!Array.isArray(region) || region.length !== 4 || !region.every(Number.isSafeInteger)) continue
    const [x, y, w, h] = region
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > image.width || y + h > image.height) continue
    result[id] = { src: image.src, region: [x, y, w, h] }
  }
  return result
}
