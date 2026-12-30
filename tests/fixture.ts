import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import type { TestContext } from 'node:test'
import schema from '../sample/tools/tables/schemas/monsters.schema.json'
import { Projects } from '../src/main/projects'

export function initRepo(cwd: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Balance Test')
  git('config', 'user.email', 'balance@example.invalid')
  git('config', 'commit.gpgSign', 'false')
  git('config', 'core.hooksPath', '.git/no-hooks')
  git('add', '.')
  git('commit', '-qm', 'initial')
  return git
}

export async function addTable(root: string, id: string) {
  const row = {
    type: 'object', required: ['rate', 'cap'], additionalProperties: false,
    properties: {
      rate: { title: '系数', type: 'number', minimum: -1, multipleOf: 0.05, 'x-group': '系数',
        'x-less-or-equal': 'cap', 'x-game-key': 'rate' },
      cap: { type: 'integer', maximum: 8 },
    },
  }
  const rules = {
    type: 'object', required: ['schema_version', id], additionalProperties: false,
    properties: {
      schema_version: { const: 3 },
      [id]: {
        type: 'object', required: ['a', 'b'], additionalProperties: false,
        properties: { a: row, b: { ...row, title: '<b>二</b>' } },
      },
    },
  }
  const data = { schema_version: 3, [id]: { a: { rate: -0.15, cap: 2 }, b: { rate: 1, cap: 5 } } }
  const schemaFile = join(root, 'tools/tables/schemas', id + '.schema.json')
  const dataFile = join(root, 'data', id + '.json')
  await writeFile(schemaFile, JSON.stringify(rules))
  await writeFile(dataFile, JSON.stringify(data))
  return { dataFile, schemaFile }
}

export async function fixture(t: TestContext) {
  await mkdir('.local', { recursive: true })
  const home = await mkdtemp(resolve('.local/run-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const projects = new Projects(home, resolve('sample'))
  const project = await projects.openSample()
  const file = join(project.directory, 'data/monsters.json')
  return { projects, project, home, file }
}

// A 4 x 2 sheet with a red frame followed by a green one. No game assets in tests.
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARAz/kRCEAgBrrgf5WS318wAAAABJRU5ErkJggg==', 'base64')

export async function setIcons(root: string, icons: Record<string, unknown>) {
  const rules = structuredClone(schema)
  for (const [id, row] of Object.entries(rules.properties.monsters.properties)) {
    if (id in icons) Object.assign(row, { 'x-icon': icons[id] })
  }
  const path = join(root, 'tools/tables/schemas/monsters.schema.json')
  await writeFile(path, JSON.stringify(rules))
  return path
}
