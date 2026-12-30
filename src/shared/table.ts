import schema from '../../sample/tools/tables/schemas/monsters.schema.json'

export const groups = ['基础属性', '移动', '跳跃', '吐弹', '跳砸'] as const
export type Group = typeof groups[number]
export type GameData = { schema_version: 1; monsters: Record<string, Record<string, number>> }
export type Patch = { key: string; value: string }
export type Change = Patch & { before: string }

const definitions = schema.properties.monsters.properties
export const rows = Object.entries(definitions).map(([id, row]) => ({ id, name: row.title }))
export const fields = Object.entries(definitions).flatMap(([id, row]) =>
  Object.entries(row.properties).map(([column, rule]) => ({
    key: rule['x-game-key'], group: rule['x-group'] as Group, unit: rule['x-unit'],
    id, column, monster: row.title, label: rule.title, integer: rule.type === 'integer',
    sign: rule['x-sign'], step: rule.multipleOf,
  })),
)
export type Field = typeof fields[number]
const byKey = new Map(fields.map(f => [f.key, f]))

export function columnsFor(group: Group) {
  const visible = fields.filter(f => f.group === group)
  return [...new Set(visible.map(f => f.column))].map(column => {
    const members = visible.filter(f => f.column === column)
    return {
      column, unit: members[0].unit,
      label: new Set(members.map(f => f.label)).size > 1 ? '移动 / 巡逻速度' : members[0].label,
      cells: new Map(members.map(f => [f.id, f])),
    }
  })
}

export function constraint(f: Field) {
  const sign = f.sign === 'positive' ? '正数（> 0）' : '非负数（≥ 0）'
  return `${sign}，${f.integer ? '仅限整数' : '最多两位小数'} · ${f.unit}`
}

export function validSign(sign: string, value: number) {
  return Number.isFinite(value) && (sign === 'positive' ? value > 0 : sign === 'nonnegative' && value >= 0)
}

export function validPrecision(step: number, text: string) {
  return step === 1 ? /^\d+$/.test(text) : step === 0.01 && /^\d+(?:\.\d{1,2})?$/.test(text)
}

function canonical(text: string) {
  return text.replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

export function issue(f: Field, text: string) {
  if (!text) return '必填，不能为空'
  if (!validPrecision(f.step, text) || !validSign(f.sign, Number(text))) return constraint(f)
  if (String(Number(text)) !== canonical(text)) return '数值无法精确保存，请减少有效位数'
  return ''
}

// Only a known game key can address a writable cell, even across IPC.
export function checkPatches(input: unknown): asserts input is Patch[] {
  if (!Array.isArray(input) || input.length > fields.length) throw Error('修改记录格式无效')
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
  constructor(readonly source: GameData) {}

  original(f: Field) { return String(this.source.monsters[f.id][f.column]) }
  value(f: Field) { return this.edits.get(f.key) ?? this.original(f) }
  changed(f: Field) { return this.edits.has(f.key) }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  get changes() {
    return fields.filter(f => this.changed(f)).map(f => ({
      key: f.key, value: this.value(f), before: this.original(f), field: f,
    }))
  }
  get patches() { return this.changes.map(({ key, value }) => ({ key, value })) }
  get errors() {
    const result = new Map<string, string>()
    for (const f of fields) {
      const message = issue(f, this.value(f))
      if (message) result.set(f.key, message)
    }
    const hold = 'mushroom_hold', range = 'mushroom_range'
    if (!result.has(hold) && !result.has(range)
      && Number(this.value(byKey.get(hold)!)) > Number(this.value(byKey.get(range)!))) {
      result.set(hold, '停步距离不得超过吐弹距离')
    }
    return result
  }

  edit(patches: Patch[]) {
    checkPatches(patches)
    const transaction = patches.map(({ key, value }) => {
      const f = byKey.get(key)!
      const normalized = issue(f, value) ? value : canonical(value)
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
      if (p[side] === this.original(byKey.get(p.key)!)) this.edits.delete(p.key)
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
      // Scale in decimal units so large values never lose cents during rounding.
      const [whole, fraction = ''] = this.value(f).split('.')
      const units = BigInt(f.integer ? whole : whole + fraction.padEnd(2, '0'))
      const rounded = (units * scaled + 5000n) / 10000n
      const value = f.integer ? String(rounded) : `${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}`
      return { key: f.key, value }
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
        if (message) throw Error(`${f.monster} · ${f.label}：${message}，未粘贴`)
        patches.push({ key: f.key, value })
      })
    })
    this.edit(patches)
  }
  serialize() {
    const error = this.errors.entries().next().value
    if (error) throw Error(`${error[0]}：${error[1]}`)
    const monsters: GameData['monsters'] = {}
    for (const f of fields) (monsters[f.id] ??= {})[f.column] = Number(this.value(f))
    return JSON.stringify({ schema_version: 1, monsters }, null, 2) + '\n'
  }
}
