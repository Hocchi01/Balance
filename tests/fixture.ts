import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import type { TestContext } from 'node:test'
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
