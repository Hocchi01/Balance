export type Group = string
export type GameData = { schema_version: number; [key: string]: unknown }
export type Values = Record<string, Record<string, number>>
export type Patch = { key: string; value: string }
export type Change = Patch & { before: string }
export interface Field {
  id: string
  column: string
  rowName: string
  key: string
  gameKey: string
  label: string
  group: string
  unit: string
  integer: boolean
  sign?: 'positive' | 'nonnegative'
  step?: number
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  lessOrEqual?: string
}
export interface Definition {
  id: string
  title: string
  rows: { id: string; name: string }[]
  groups: string[]
  fields: Field[]
}

export function columnsFor(group: Group, fields: Field[]) {
  const columns = new Map<string, Field[]>()
  for (const f of fields) {
    if (f.group !== group) continue
    const key = JSON.stringify([f.column, f.unit])
    if (!columns.has(key)) columns.set(key, [])
    columns.get(key)!.push(f)
  }
  return [...columns.values()].map(members => ({
    column: members[0].column, unit: members[0].unit,
    label: [...new Set(members.map(f => f.label))].join(' / '),
    cells: new Map(members.map(f => [f.id, f])),
  }))
}

export function constraint(f: Field) {
  const parts = []
  if (f.sign) parts.push(f.sign === 'positive' ? '正数（> 0）' : '非负数（≥ 0）')
  if (f.integer) parts.push('仅限整数')
  if (f.step === 0.01 && !f.integer) parts.push('最多两位小数')
  else if (f.step && !(f.integer && f.step === 1)) parts.push('步长 ' + f.step)
  if (f.minimum !== undefined) parts.push('≥ ' + f.minimum)
  if (f.maximum !== undefined) parts.push('≤ ' + f.maximum)
  if (f.exclusiveMinimum !== undefined) parts.push('> ' + f.exclusiveMinimum)
  if (f.exclusiveMaximum !== undefined) parts.push('< ' + f.exclusiveMaximum)
  return [parts.join('，') || '有限数字', f.unit].filter(Boolean).join(' · ')
}

// Use decimal units for exact multipleOf checks and batch rounding.
function decimal(value: string) {
  const [mantissa, exp = '0'] = value.toLowerCase().split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const scale = fraction.length - Number(exp)
  return { units: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale)), scale: Math.max(0, scale) }
}

function format(units: bigint, scale: number) {
  const sign = units < 0n ? '-' : ''
  const text = (units < 0n ? -units : units).toString().padStart(scale + 1, '0')
  return sign + (scale ? text.slice(0, -scale) + '.' + text.slice(-scale).replace(/0+$/, '') : text).replace(/\.$/, '')
}

export function display(value: number) {
  const { units, scale } = decimal(String(value))
  return format(units, scale)
}

export function issue(f: Field, text: string) {
  if (!text) return '必填，不能为空'
  const n = Number(text)
  if (!/^-?\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(n)
    || (f.integer && text.includes('.'))
    || (f.sign === 'positive' && n <= 0) || (f.sign === 'nonnegative' && n < 0)
    || (f.minimum !== undefined && n < f.minimum) || (f.maximum !== undefined && n > f.maximum)
    || (f.exclusiveMinimum !== undefined && n <= f.exclusiveMinimum)
    || (f.exclusiveMaximum !== undefined && n >= f.exclusiveMaximum)) return constraint(f)
  const value = decimal(text)
  if (f.step) {
    const step = decimal(String(f.step))
    if (value.units * 10n ** BigInt(step.scale) % (step.units * 10n ** BigInt(value.scale))) return constraint(f)
  }
  if (display(n) !== format(value.units, value.scale)) return '数值无法精确保存，请减少有效位数'
  return ''
}

function multiplyValue(f: Field, text: string, scaled: bigint) {
  const value = decimal(text)
  const product = value.units * scaled
  const scale = value.scale + 4
  if (!f.step && !f.integer) return format(product, scale)
  const step = decimal(String(f.step ?? 1))
  const divisor = step.units * 10n ** BigInt(scale)
  const absolute = (product < 0n ? -product : product) * 10n ** BigInt(step.scale)
  const nearest = (absolute + divisor / 2n) / divisor
  return format(nearest * step.units * (product < 0n ? -1n : 1n), step.scale)
}

// Only a known cell key can address a writable cell, even across IPC.
export function checkPatches(input: unknown, fields: Field[]): asserts input is Patch[] {
  if (!Array.isArray(input) || input.length > fields.length) throw Error('修改记录格式无效')
  const byKey = new Set(fields.map(f => f.key))
  const seen = new Set<string>()
  for (const item of input) {
    if (!item || !byKey.has(item.key) || seen.has(item.key) || typeof item.value !== 'string'
      || item.value.length > 128 || /[\x00-\x1f]/.test(item.value)) throw Error('包含非法字段、重复字段或无效输入')
    seen.add(item.key)
  }
}

export class Sheet {
  private edits = new Map<string, string>()
  private past: Change[][] = []
  private future: Change[][] = []
  private byKey: Map<string, Field>
  constructor(readonly source: GameData, readonly definition: Definition) {
    this.byKey = new Map(definition.fields.map(f => [f.key, f]))
  }

  original(f: Field) { return display((this.source[this.definition.id] as Values)[f.id][f.column]) }
  value(f: Field) { return this.edits.get(f.key) ?? this.original(f) }
  changed(f: Field) { return this.edits.has(f.key) }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  get changes() {
    return this.definition.fields.filter(f => this.changed(f)).map(f => ({
      key: f.key, value: this.value(f), before: this.original(f), field: f,
    }))
  }
  get patches() { return this.changes.map(({ key, value }) => ({ key, value })) }
  get errors() {
    const result = new Map<string, string>()
    for (const f of this.definition.fields) {
      const message = issue(f, this.value(f))
      if (message) result.set(f.key, message)
    }
    for (const field of this.definition.fields) {
      if (!field.lessOrEqual || result.has(field.key) || result.has(field.lessOrEqual)) continue
      const other = this.byKey.get(field.lessOrEqual)!
      if (Number(this.value(field)) > Number(this.value(other)))
        result.set(field.key, field.label + '不得超过' + other.label)
    }
    return result
  }

  edit(patches: Patch[]) {
    checkPatches(patches, this.definition.fields)
    const transaction = patches.map(({ key, value }) => {
      const f = this.byKey.get(key)!
      const normalized = issue(f, value) ? value : display(Number(value))
      return { key, value: normalized, before: this.value(f) }
    }).filter(p => p.before !== p.value)
    if (!transaction.length) return
    this.apply(transaction, 'value')
    this.past.push(transaction)
    if (this.past.length > 200) this.past.shift()
    this.future.length = 0
  }
  private apply(transaction: Change[], side: 'value' | 'before') {
    for (const p of transaction) {
      if (p[side] === this.original(this.byKey.get(p.key)!)) this.edits.delete(p.key)
      else this.edits.set(p.key, p[side])
    }
  }
  undo() {
    const tx = this.past.pop()
    if (!tx) return
    this.apply(tx, 'before')
    this.future.push(tx)
  }
  redo() {
    const tx = this.future.pop()
    if (!tx) return
    this.apply(tx, 'value')
    this.past.push(tx)
  }
  restore(selection: Field[]) {
    this.edit(selection.map(f => ({ key: f.key, value: this.original(f) })))
  }
  multiply(selection: Field[], factor: string) {
    if (!/^\d+(?:\.\d{1,4})?$/.test(factor) || !(Number(factor) > 0 && Number(factor) <= 10000))
      throw Error('请输入大于 0、最多四位小数且不超过 10000 的倍率')
    const scaled = BigInt(Math.round(Number(factor) * 10000))
    this.edit(selection.map(f => {
      if (issue(f, this.value(f))) throw Error('请先修正选区内的无效值')
      return { key: f.key, value: multiplyValue(f, this.value(f), scaled) }
    }))
  }
  paste(text: string, targets: (Field | undefined)[][]) {
    if (text.length > 8192) throw Error('粘贴内容过大')
    const matrix = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'))
    const patches: Patch[] = []
    matrix.forEach((line, r) => {
      if (line.length !== matrix[0].length || !targets[r] || line.length > targets[r].length)
        throw Error('粘贴区域越界或各行列数不一致')
      line.forEach((value, c) => {
        const f = targets[r][c]
        if (!f && (value === '' || value === '—')) return
        if (!f) throw Error('粘贴包含只读单元格，已取消整次操作')
        const message = issue(f, value)
        if (message) throw Error(`${f.rowName} · ${f.label}：${message}，未粘贴`)
        patches.push({ key: f.key, value })
      })
    })
    this.edit(patches)
  }
  serialize() {
    const error = this.errors.entries().next().value
    if (error) throw Error(`${error[0]}：${error[1]}`)
    const data = structuredClone(this.source)
    const values = data[this.definition.id] as Values
    for (const f of this.definition.fields) values[f.id][f.column] = Number(this.value(f))
    return JSON.stringify(data, null, 2) + '\n'
  }
}
