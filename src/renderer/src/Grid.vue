<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FormatModule, ResizeTableModule, Tabulator, type ColumnDefinition } from 'tabulator-tables'
import 'tabulator-tables/dist/css/tabulator.min.css'
import { columnsFor, type Group, type Field, type Sheet } from '../../shared/table'
import type { ProjectIcons } from '../../shared/project'
import { portrait } from './portraits'

const props = defineProps<{ group: Group; sheet: Sheet; errors: Map<string, string>; icons?: ProjectIcons }>()
const emit = defineEmits<{
  select: [cells: Field[], active: Field | undefined, size: number]
  edited: []
  message: [text: string]
}>()

const host = ref<HTMLElement>()
const { rows, fields } = props.sheet.definition
const columns = computed(() => columnsFor(props.group, fields))
const matrix = computed(() => rows.map(r => columns.value.map(c => c.cells.get(r.id))))
const barRatios = computed(() => columns.value.map((_, c) => {
  const values = matrix.value.map(row => {
    const field = row[c]
    return field && !props.errors.has(field.key) ? Number(props.sheet.value(field)) : 0
  })
  const max = Math.max(...values)
  return values.map(value => max > 0 ? Math.max(0, value / max) : 0)
}))
let table: Tabulator | undefined
let ready = false
type Point = { r: number; c: number }
let start: Point = { r: 0, c: 0 }, end = start
let dragging = false
let editor: HTMLInputElement | undefined
let cancelEdit: (() => void) | undefined

// The one fixed ID column reuses the row nodes across views.
const portraits = new Map<string, HTMLElement>()
function identity(id: string, name: string) {
  if (!portraits.has(id)) portraits.set(id, portrait(id, name, props.icons?.[id]))
  return portraits.get(id)!
}
watch(() => props.icons, () => {
  portraits.clear()
  if (!ready) return
  for (const { id, name } of rows) {
    table!.getRow(id).getCell('id').getElement().replaceChildren(identity(id, name))
  }
})

function definitions(): ColumnDefinition[] {
  return [{
    field: 'id', title: '名称 / ID', width: 160,
    formatter: cell => identity(cell.getValue(), cell.getRow().getData().name),
  }, ...columns.value.map(({ label, unit, cells }, index): ColumnDefinition => ({
    field: 'value' + index, title: '', minWidth: Math.max(88, 24 + 13 * Math.max(label.length, unit.length)),
    titleFormatter: () => {
      const title = document.createElement('span')
      const small = document.createElement('small')
      small.textContent = unit
      title.append(label + ' ', small)
      title.title = [label, unit].filter(Boolean).join(' · ')
      return title
    },
    headerHozAlign: 'right', hozAlign: 'right',
    formatter: cell => {
      const field = cells.get(cell.getRow().getIndex())
      const span = document.createElement('span')
      span.textContent = field ? props.sheet.value(field) : '—'
      return span
    },
  }))]
}

function element({ r, c }: Point) {
  return table!.getRow(rows[r].id).getCell('value' + c).getElement()
}
function rectangle() {
  const top = Math.min(start.r, end.r), left = Math.min(start.c, end.c)
  return matrix.value.slice(top, Math.max(start.r, end.r) + 1)
    .map(row => row.slice(left, Math.max(start.c, end.c) + 1))
}
function paint() {
  if (!ready) return
  matrix.value.forEach((row, r) => row.forEach((f, c) => {
    const cell = element({ r, c })
    const selected = (start.r - r) * (end.r - r) <= 0 && (start.c - c) * (end.c - c) <= 0
    cell.dataset.r = String(r)
    cell.dataset.c = String(c)
    cell.style.setProperty('--bar-ratio', String(barRatios.value[c][r]))
    cell.classList.toggle('picked', selected)
    cell.classList.toggle('cursor', end.r === r && end.c === c)
    cell.classList.toggle('locked', !f)
    cell.classList.toggle('modified', !!f && props.sheet.changed(f))
    cell.classList.toggle('invalid', !!f && props.errors.has(f.key))
    cell.setAttribute('aria-readonly', String(!f))
    cell.setAttribute('aria-selected', String(selected))
    const span = cell.querySelector('span')
    const value = f ? props.sheet.value(f) || '空值' : '—'
    cell.title = f ? props.errors.get(f.key) ?? `${f.label} · ${value} ${f.unit}` : '此行不适用'
    if (span && span.textContent !== value) span.textContent = value
  }))
}

function focus() { host.value?.focus({ preventScroll: true }) }
function select(point: Point, extend = false, scroll = true) {
  if (!extend) start = point
  end = point
  const all = rectangle().flat()
  emit('select', all.filter((f): f is Field => !!f), matrix.value[end.r][end.c], all.length)
  paint()
  if (ready && scroll) element(end).scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function locate(f?: Field) {
  const r = f ? rows.findIndex(row => row.id === f.id) : matrix.value.findIndex(row => row.some(Boolean))
  const c = matrix.value[r].findIndex(field => f ? field?.key === f.key : !!field)
  select({ r, c: Math.max(c, 0) })
  focus()
}
defineExpose({ locate, focus })
onMounted(() => {
  Tabulator.registerModule([FormatModule, ResizeTableModule])
  table = new Tabulator(host.value!, {
    data: rows.map(row => ({ ...row })), layout: 'fitColumns', height: '100%',
    columns: definitions(), rowHeight: 49, renderVertical: 'basic',
  })
  table.on('tableBuilt', () => {
    ready = true
    locate()
  })
  table.on('renderComplete', paint)
  window.addEventListener('pointerup', stopDrag)
})
onBeforeUnmount(() => {
  ready = false
  window.removeEventListener('pointerup', stopDrag)
  table?.destroy()
})
watch(() => props.group, () => {
  if (!ready) return
  table!.setColumns(definitions())
  locate()
})
watch(() => props.errors, paint)

function pointer(event: PointerEvent) {
  if (event.target instanceof HTMLInputElement || !ready) return
  const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-r]')
  if (!cell) return
  const down = event.type === 'pointerdown'
  if (down && event.button === 0) {
    event.preventDefault()
    focus()
    dragging = true
  }
  if (!dragging) return
  select({ r: Number(cell.dataset.r), c: Number(cell.dataset.c) }, !down || event.shiftKey, !down)
}
function stopDrag() { dragging = false }
function move(dr: number, dc: number, extend: boolean) {
  const r = Math.min(rows.length - 1, Math.max(0, end.r + dr))
  const c = Math.min(columns.value.length - 1, Math.max(0, end.c + dc))
  select({ r, c }, extend)
}
function edit(initial?: string) {
  const f = matrix.value[end.r][end.c]
  if (!f || editor) return
  const key = f.key
  const cell = element(end)
  const input = document.createElement('input')
  editor = input
  input.maxLength = 128
  input.setAttribute('aria-label', `${f.rowName} ${f.label}`)
  input.value = initial ?? props.sheet.value(f)
  input.inputMode = 'decimal'
  function finish(cancel: boolean) {
    if (editor !== input) return
    editor = undefined
    cancelEdit = undefined
    input.remove()
    if (cancel) return
    try {
      props.sheet.edit([{ key, value: input.value }])
      emit('edited')
    } catch (err) { emit('message', (err as Error).message) }
  }
  cancelEdit = () => { finish(true); focus() }
  input.onblur = () => finish(false)
  input.onkeydown = e => {
    if (e.isComposing || !['Enter', 'Tab', 'Escape'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    finish(e.key === 'Escape')
    focus()
    if (e.key === 'Tab') move(0, e.shiftKey ? -1 : 1, false)
  }
  cell.append(input)
  input.focus()
  if (initial === undefined) input.select()
}
function keydown(e: KeyboardEvent) {
  if (!ready || editor || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
  const directions: Record<string, [number, number]> = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    Tab: [0, e.shiftKey ? -1 : 1],
  }
  if (directions[e.key]) move(...directions[e.key], e.shiftKey && e.key !== 'Tab')
  else if (['F2', 'Enter'].includes(e.key)) edit()
  else if (/^[0-9.\-]$/.test(e.key)) edit(e.key)
  else if (['Backspace', 'Delete'].includes(e.key)) edit('')
  else return
  e.preventDefault()
}
function copy(event: ClipboardEvent) {
  if (editor || !event.clipboardData) return
  event.preventDefault()
  event.clipboardData.setData('text/plain', rectangle()
    .map(row => row.map(f => f ? props.sheet.value(f) : '').join('\t')).join('\n'))
}
function paste(event: ClipboardEvent) {
  if (!event.clipboardData) return
  const text = event.clipboardData.getData('text/plain')
  if (editor && !/[\t\n\r]/.test(text)) return
  event.preventDefault()
  cancelEdit?.()
  try {
    const targets = matrix.value.slice(Math.min(start.r, end.r)).map(row => row.slice(Math.min(start.c, end.c)))
    props.sheet.paste(text, targets)
    emit('edited')
  } catch (err) { emit('message', (err as Error).message) }
}
</script>
<template>
  <div class="grid-wrap">
    <div ref="host" tabindex="0" :aria-label="sheet.definition.title + '数值表'" @keydown="keydown" @pointerdown="pointer"
      @pointerover="pointer" @dblclick="($event.target as HTMLElement).closest('[data-r]') && edit()"
      @copy="copy" @paste="paste"></div>
  </div>
</template>
