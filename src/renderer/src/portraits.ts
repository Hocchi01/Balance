import type { ProjectIcon } from '../../shared/project'

// Small, original pixel silhouettes for scanning the fixed monster column.
const shapes: Record<string, [string, string, string]> = {
  slime: ['#76d8a3', 'M5 4h6v2h2v2h1v5H2V8h1V6h2z', 'M4 7h3v1H4z'],
  warden: ['#a5aff4', 'M1 2h2v2h2v1h6V4h2V2h2v7h-2v3h-2v2H5v-2H3V9H1z', 'M4 6h3v1H4zm5 0h3v1H9z'],
  crab: ['#f59878', 'M1 5h2V3h1v5h2V6h4v2h2V3h1v2h2v5h-2v2h1v2h-2v-2H4v2H2v-2h1v-2H1z', 'M1 6h2v2H1zm12 0h2v2h-2z'],
  mushroom: ['#f390ab', 'M5 2h6v2h2v2h2v4h-3v4H4v-4H1V6h2V4h2z', 'M4 9h8v5H4zm2-6h3v2H6zM3 6h2v2H3zm8-1h2v2h-2z'],
  slime_king: ['#edc174', 'M3 2h2v2h2V1h2v3h2V2h2v5h1v2h1v5H1V9h1V7h1z', 'M4 6h8v1H4z'],
}

async function paintIcon(node: HTMLElement, icon: ProjectIcon) {
  const sheet = new Image()
  sheet.src = icon.src
  await sheet.decode()
  const [x, y, width, height] = icon.region
  if (x + width > sheet.naturalWidth || y + height > sheet.naturalHeight) return
  const canvas = document.createElement('canvas')
  const scale = 32 / Math.max(width, height)
  canvas.width = canvas.height = 32
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(sheet, x, y, width, height, Math.floor((32 - w) / 2), Math.floor((32 - h) / 2), w, h)
  node.firstElementChild?.replaceWith(canvas)
}

export function portrait(id: string, label: string, icon?: ProjectIcon) {
  const shape = Object.hasOwn(shapes, id) ? shapes[id] : undefined
  const [color, body, shine] = shape ?? ['#8196b5', 'M2 2h12v12H2z', 'M4 5h8v1H4zm0 3h8v1H4zm0 3h5v1H4z']
  const eyes = id === 'mushroom' ? 10 : 9
  const node = document.createElement('div')
  node.className = 'identity'
  node.innerHTML = `<svg width="23" height="23" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="${color}" d="${body}"/><path fill="#fff" opacity=".54" d="${shine}"/>
    ${shape ? `<path fill="#1b2331" d="M5 ${eyes}h2v2H5zm4 0h2v2H9z"/>` : ''}</svg>`
  const caption = document.createElement('div')
  const small = document.createElement('small')
  small.textContent = id
  caption.append(label, small)
  node.append(caption)
  node.title = label + ' / ' + id
  // Keep the fallback visible until a valid frame has been drawn.
  if (icon) void paintIcon(node, icon).catch(() => {})
  return node
}
