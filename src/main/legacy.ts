import { isDeepStrictEqual } from 'node:util'
import type { Field } from '../shared/table'
import schema from '../../sample/tools/tables/schemas/monsters.schema.json'

// Used only to recognize existing local samples and their draft fingerprints.
// The old numeric bounds never participate in validation or editing.
function previousSchema() {
  const bounds: Record<string, [number, number]> = {
    health: [1, 2000], damage: [0, 100], cooldown: [0.1, 5], speed: [0, 320], walk_rate: [0.1, 4],
    hop_interval: [0.1, 2], hop_distance: [8, 160], hop_charge: [0.05, 1], hop_air: [0.08, 1],
    hop_height: [0, 32], mushroom_speed: [1, 640], mushroom_range: [1, 600], hold: [0, 600],
    king_range: [8, 480], radius: [4, 160],
  }
  const old = structuredClone(schema)
  for (const row of Object.values(old.properties.monsters.properties)) {
    for (const [column, rule] of Object.entries(row.properties)) {
      const [minimum, maximum] = bounds[rule['x-game-key']] ?? bounds[column]
      const { title, type, 'x-sign': sign, ...rest } = rule
      Object.assign(row.properties, { [column]: { title, type, minimum, maximum, ...rest } })
    }
  }
  return old
}

const previous = previousSchema()
export const previousRules = JSON.stringify(previous, null, 2) + '\n'

export const originalId = schema.required.find(key => key !== 'schema_version')!

export function normalizeLegacy(input: Record<string, unknown>) {
  return isDeepStrictEqual(input, previous) || isDeepStrictEqual(input, schema) ? schema : undefined
}

export function applyLegacyRules(fields: Field[]) {
  for (const f of fields) f.key = f.gameKey
  fields.find(f => f.key === 'mushroom_hold')!.lessOrEqual = 'mushroom_range'
}
