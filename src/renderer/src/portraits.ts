// Small, original pixel silhouettes for scanning the fixed monster column.
const shapes: Record<string, [string, string, string]> = {
  slime: ['#76d8a3', 'M5 4h6v2h2v2h1v5H2V8h1V6h2z', 'M4 7h3v1H4z'],
  warden: ['#a5aff4', 'M1 2h2v2h2v1h6V4h2V2h2v7h-2v3h-2v2H5v-2H3V9H1z', 'M4 6h3v1H4zm5 0h3v1H9z'],
  crab: ['#f59878', 'M1 5h2V3h1v5h2V6h4v2h2V3h1v2h2v5h-2v2h1v2h-2v-2H4v2H2v-2h1v-2H1z', 'M1 6h2v2H1zm12 0h2v2h-2z'],
  mushroom: ['#f390ab', 'M5 2h6v2h2v2h2v4h-3v4H4v-4H1V6h2V4h2z', 'M4 9h8v5H4zm2-6h3v2H6zM3 6h2v2H3zm8-1h2v2h-2z'],
  slime_king: ['#edc174', 'M3 2h2v2h2V1h2v3h2V2h2v5h1v2h1v5H1V9h1V7h1z', 'M4 6h8v1H4z'],
}

export function portrait(id: string, label: string) {
  const [color, body, shine] = shapes[id]
  const eyes = id === 'mushroom' ? 10 : 9
  const node = document.createElement('div')
  node.className = 'identity'
  node.innerHTML = `<svg width="23" height="23" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="${color}" d="${body}"/><path fill="#fff" opacity=".54" d="${shine}"/>
    <path fill="#1b2331" d="M5 ${eyes}h2v2H5zm4 0h2v2H9z"/></svg>
    <div>${label}<small>${id}</small></div>`
  return node
}
