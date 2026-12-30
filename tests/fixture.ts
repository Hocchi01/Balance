import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import type { TestContext } from 'node:test'
import schema from '../sample/tools/tables/schemas/monsters.schema.json'
import { Projects } from '../src/main/projects'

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
