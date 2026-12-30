import type { Definition, Field, GameData } from '../shared/table'
import { normalizeLegacy, applyLegacyRules } from './legacy'

type Json = Record<string, unknown>
function object(value: unknown, at: string): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(at + ' 应为对象')
  return value as Json
}

function text(value: unknown, fallback: string) {
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw Error('字段说明必须为字符串')
  return value.trim() || fallback
}

function supported(node: Json, extra: string[], at: string) {
  const allowed = ['type', 'title', 'description', 'default', 'examples', '$comment', ...extra]
  for (const key of Object.keys(node)) {
    if (!allowed.includes(key)) throw Error(`结构不兼容，${at} 不支持 ${key}`)
  }
}

// Validate only the fixed-depth, numeric subset. Never compile project input as code.
function properties(node: Json, data: Json, at: string, extra: string[] = []) {
  supported(node, ['properties', 'required', 'additionalProperties', ...extra], at)
  if (node.type !== 'object' || (node.additionalProperties !== undefined && node.additionalProperties !== false))
    throw Error(at + ' 结构不兼容，请使用固定字段的对象')
  const props = object(node.properties, at + '.properties')
  const required = node.required ?? []
  if (!Array.isArray(required) || required.some(k => typeof k !== 'string' || !Object.hasOwn(props, k)))
    throw Error(at + ' 的 required 无效')
  for (const key of required) if (!Object.hasOwn(data, key)) throw Error(at + ' 缺少必填项 ' + key)
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(props, key) || !key.trim() || ['__proto__', 'prototype', 'constructor'].includes(key))
      throw Error(at + ' 存在未知或不安全的键 ' + key)
  }
  return props
}

const bounds = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'] as const
function readField(row: { id: string; name: string }, column: string, rule: Json): Field {
  const at = row.id + '.' + column
  supported(rule, ['multipleOf', ...bounds, 'x-unit', 'x-group', 'x-sign', 'x-game-key', 'x-less-or-equal'], at)
  if (rule.type !== 'number' && rule.type !== 'integer') throw Error(at + ' 只支持 number 或 integer')
  const sign = rule['x-sign']
  if (sign !== undefined && sign !== 'positive' && sign !== 'nonnegative') throw Error(at + ' 的 x-sign 无效')
  const step = rule.multipleOf
  if (step !== undefined && (typeof step !== 'number' || !Number.isFinite(step) || step <= 0))
    throw Error(at + ' 的 multipleOf 必须为正数')
  const field: Field = {
    id: row.id, rowName: row.name, column, integer: rule.type === 'integer', sign, step,
    label: text(rule.title, column), group: text(rule['x-group'], '基础属性'),
    key: JSON.stringify([row.id, column]), gameKey: text(rule['x-game-key'], at), unit: text(rule['x-unit'], ''),
    lessOrEqual: text(rule['x-less-or-equal'], '') || undefined,
  }
  for (const name of bounds) {
    const limit = rule[name]
    if (limit === undefined) continue
    if (typeof limit !== 'number' || !Number.isFinite(limit)) throw Error(at + ' 的 ' + name + ' 无效')
    field[name] = limit
  }
  return field
}

export function describe(id: string, rules: unknown, data: GameData) {
  // Exclude optional artwork from draft fingerprints without mutating the source.
  const input = object(structuredClone(rules), id)
  const icons = new Map<string, unknown>()
  const entries = object(input.properties, id + ' 结构不兼容')
  const collection = object(entries[id], id)
  const members = object(collection.properties, id)
  for (const [key, value] of Object.entries(members)) {
    const row = object(value, key)
    if (Object.hasOwn(row, 'x-icon')) {
      icons.set(key, row['x-icon'])
      delete row['x-icon']
    }
  }
  const original = normalizeLegacy(input)
  const root = original ?? input
  const baseRules = JSON.stringify(root, null, 2) + '\n'
  const props = properties(root, object(data, id), id, ['$schema', '$id'])
  const version = object(props.schema_version, 'schema_version')
  supported(version, ['const'], 'schema_version')
  if (Object.keys(props).length !== 2 || !Number.isSafeInteger(data.schema_version)
    || version.const !== data.schema_version
    || (version.type !== undefined && version.type !== 'integer' && version.type !== 'number'))
    throw Error('schema_version 或表名不匹配')
  const values = object(data[id], id)
  const table = object(props[id], id)
  const rowRules = properties(table, values, id)
  const title = text(table.title, text(root.title, id))
  const rows: Definition['rows'] = []
  const fields: Field[] = []
  for (const [key, value] of Object.entries(rowRules)) {
    if (!Object.hasOwn(values, key)) continue
    const row = object(value, key)
    const entry = { id: key, name: text(row.title, key) }
    const cells = object(values[key], key)
    const columns = properties(row, cells, key)
    rows.push(entry)
    for (const [column, rule] of Object.entries(columns)) {
      if (!Object.hasOwn(cells, column)) continue
      const field = readField(entry, column, object(rule, column))
      if (field.lessOrEqual) field.lessOrEqual = JSON.stringify([key, field.lessOrEqual])
      if (typeof cells[column] !== 'number' || !Number.isFinite(cells[column]))
        throw Error(key + '.' + column + ' 必须为有限数字')
      fields.push(field)
    }
  }
  if (!fields.length) throw Error('没有可编辑的数值字段')
  if (original) applyLegacyRules(fields)
  const keys = new Set(fields.map(f => f.key))
  for (const f of fields) {
    if (f.lessOrEqual && !keys.has(f.lessOrEqual)) throw Error('关联字段不存在 ' + f.lessOrEqual)
  }
  const groups = [...new Set(fields.map(f => f.group))]
  const definition: Definition = { id, title, rows, fields, groups }
  return { definition, icons, baseRules, legacy: !!original }
}
