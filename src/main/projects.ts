import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import Ajv from 'ajv'
import schema from '../../sample/tools/tables/schemas/monsters.schema.json'
import { checkPatches, Sheet, validPrecision, validSign, type GameData } from '../shared/table'
import type { Project } from '../shared/project'
import { loadIcons } from './icons'
import { previousRules, splitSchema } from './schema'

const marker = 'project.godot'
const definition = 'tools/tables/schemas/monsters.schema.json'
const table = 'data/monsters.json'
const historyFile = 'recent-projects.json'
const recentLimit = 10
// Exclude optional display metadata from draft fingerprints.
const baseRules = JSON.stringify(schema, null, 2) + '\n'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

// Compile only the bundled v1 schema. Project JSON is never executable input to Ajv.
const ajv = new Ajv({ ownProperties: true })
ajv.addKeyword({ keyword: 'x-sign', type: 'number', schemaType: 'string', validate: validSign })
// Division by 0.01 is lossy for large JSON numbers. These are the only two
// steps supported by our fixed schema. Check their decimal form directly.
ajv.removeKeyword('multipleOf').addKeyword({
  keyword: 'multipleOf', type: 'number', schemaType: 'number',
  validate: (step: number, n: number) => validPrecision(step, String(n)),
})
for (const keyword of ['x-unit', 'x-group', 'x-game-key']) ajv.addKeyword(keyword)
const validate = ajv.compile<GameData>(schema)

// JSON.parse may round a long literal before Ajv sees it. Compare decimal
// digits and scale, allowing equivalent spellings such as 1.00 and 1e0.
function decimalParts(text: string) {
  const [mantissa, exponent = '0'] = text.toLowerCase().split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const digits = (whole + fraction).replace(/^-?0*/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  return digits.slice(0, end) + 'e' + (Number(exponent) - fraction.length + digits.length - end)
}

function parseTable(raw: string) {
  const data: unknown = JSON.parse(raw, (key, value, context?: { source?: string }) => {
    const source = context?.source
    if (typeof value === 'number' && source && source !== String(value)
      && decimalParts(source) !== decimalParts(String(value)))
      throw Error(`怪物表字段 ${key} 无法精确读取，请减少有效位数`)
    return value
  })
  if (!validate(data)) {
    const error = validate.errors![0]
    const field = error.params.missingProperty ?? error.params.additionalProperty ?? ''
    throw Error(`怪物表不符合首版结构或数值规则：${error.instancePath}/${field}（${error.keyword}）`)
  }
  new Sheet(data).serialize() // also check decimal precision and cross-field constraints
  return data
}

async function rootOf(directory: string) {
  const path = resolve(directory)
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error('请选择真实项目目录，不能使用符号链接')
  return realpath(path)
}

// Recheck ancestors for every access, including project-supplied icon paths.
async function target(root: string, name: string) {
  const file = join(root, name)
  if (relative(root, file).split(sep)[0] === '..') throw Error('路径超出项目')
  let parent = root
  for (const part of [ '', ...name.split('/').slice(0, -1) ]) {
    parent = join(parent, part)
    const info = await lstat(parent)
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('禁止通过符号链接访问项目目录')
  }
  if (await realpath(dirname(file)) !== dirname(file)) throw Error('目录位置已改变')
  return file
}

async function readBytes(root: string, name: string) {
  const file = await target(root, name)
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1) throw Error(`${name} 必须为普通文件，禁止链接`)
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = await handle.stat()
    if (actual.ino !== info.ino || actual.dev !== info.dev || actual.size > 1024 * 1024)
      throw Error(`${name} 已改变或超过 1 MiB`)
    return await handle.readFile()
  } finally { await handle.close() }
}

async function read(root: string, name: string) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readBytes(root, name))
}

async function snapshot(root: string) {
  try {
    const godot = await read(root, marker)
    const rules = await read(root, definition)
    const icons = splitSchema(rules)
    const raw = await read(root, table)
    const revision = hash(JSON.stringify([godot, rules, raw]))
    const draftRevision = rules === baseRules ? revision : hash(JSON.stringify([godot, baseRules, raw]))
    const matchesDraft = (saved: unknown) => saved === draftRevision || saved === revision
      || saved === hash(JSON.stringify([godot, previousRules, raw]))
    return { data: parseTable(raw), revision, draftRevision, icons, matchesDraft }
  } catch (err) {
    if (missing(err)) {
      if ((err as NodeJS.ErrnoException).path === join(root, marker)) throw Error('请选择包含 project.godot 的项目根目录')
      throw Error(`项目尚未接入，请检查 ${definition} 和 ${table}`)
    }
    if (err instanceof SyntaxError) throw Error('怪物表或结构文件不是有效的 JSON')
    throw err
  }
}

async function replace(root: string, name: string, content: string, beforeCommit: (raw: string) => Promise<void>) {
  const temp = name + '.' + randomUUID() + '.tmp'
  const path = await target(root, temp)
  const destination = await target(root, name)
  const mode = name === table ? (await lstat(destination).catch(err => {
    if (!missing(err)) throw err
  }))?.mode : undefined
  const handle = await open(path, 'wx', 0o600)
  try {
    let created
    try {
      created = await handle.stat()
      await handle.writeFile(content)
      if (mode !== undefined && process.platform !== 'win32') await handle.chmod(mode & 0o777)
      await handle.sync()
    } finally { await handle.close() }
    const raw = await read(root, temp)
    if (raw !== content) throw Error('写入校验失败')
    await beforeCommit(raw)
    await target(root, name)
    const finalTemp = await lstat(path)
    if (!finalTemp.isFile() || finalTemp.nlink !== 1 || finalTemp.ino !== created.ino || finalTemp.dev !== created.dev)
      throw Error('临时文件已被替换')
    await rename(path, destination)
  } catch (err) {
    try {
      await rm(await target(root, temp), { force: true })
    } catch { /* Never follow a changed directory during cleanup. */ }
    throw err
  }
}

async function draftRoot(home: string) {
  const directory = join(home, 'drafts')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  return rootOf(directory)
}

type Session = { directory: string; session: string; revision: string; draftRevision: string; data: GameData }

export class Projects {
  private active?: Session
  constructor(private home: string, private sample: string) {}

  async recent(): Promise<string[]> {
    try {
      const paths: unknown = JSON.parse(await read(await rootOf(this.home), historyFile))
      if (!Array.isArray(paths)) return []
      return [...new Set(paths.filter((path): path is string =>
        typeof path === 'string' && isAbsolute(path) && !path.includes('\0')))].slice(0, recentLimit)
    } catch (err) {
      if (missing(err) || err instanceof SyntaxError) return []
      throw err
    }
  }

  private async storeRecent(paths: string[]) {
    await replace(await rootOf(this.home), historyFile, JSON.stringify(paths), async () => {})
  }

  async forget(directory: string) {
    const paths = await this.recent()
    const next = paths.filter(path => path !== directory)
    if (paths.length !== next.length) await this.storeRecent(next)
    return next
  }

  async openRecent(directory: string) {
    if (!(await this.recent()).includes(directory)) throw Error('最近项目记录已变化，请重新选择项目')
    return this.select(directory)
  }

  async openSample() {
    await mkdir(this.home, { recursive: true, mode: 0o700 })
    const home = await rootOf(this.home)
    const directory = join(home, 'Balance Sample')
    try {
      await lstat(directory)
    } catch (err) {
      if (!missing(err)) throw err
      const template = await rootOf(this.sample)
      await snapshot(template)
      // A first launch creates a private copy. Never refill a missing file on reopen.
      const staging = join(home, 'sample-' + randomUUID())
      await mkdir(staging)
      try {
        for (const name of [marker, definition, table]) {
          await mkdir(dirname(join(staging, name)), { recursive: true })
          await replace(staging, name, await read(template, name), async () => {})
        }
        await rename(staging, directory)
      } catch (err) {
        await rm(staging, { recursive: true, force: true })
        throw err
      }
    }
    return this.load(directory)
  }

  async select(directory: string): Promise<Project> {
    const project = await this.load(directory)
    try {
      const paths = await this.recent()
      if (paths[0] !== project.directory) {
        const next = [project.directory, ...paths.filter(path => path !== project.directory)]
        await this.storeRecent(next.slice(0, recentLimit))
      }
    } catch {
      project.notice = [project.notice, '未能保存最近项目记录。'].filter(Boolean).join(' ')
    }
    return project
  }

  private async load(directory: string): Promise<Project> {
    const root = await rootOf(directory)
    const { data, revision, draftRevision, icons, matchesDraft } = await snapshot(root)
    const result: Project = { directory: root, session: randomUUID(), data }
    if (icons.size) result.icons = await loadIcons(icons, name => readBytes(root, name))
    try {
      const draft = JSON.parse(await read(await rootOf(join(this.home, 'drafts')), hash(root) + '.json'))
      checkPatches(draft.patches)
      if (matchesDraft(draft.revision)) result.draft = draft.patches
      else result.notice = '源文件已变化，旧草稿未自动载入。再次保存将替换旧草稿。'
    } catch (err) {
      if (!missing(err)) result.notice = '本机草稿无法读取，已打开源文件。'
    }
    this.active = { directory: root, session: result.session, data, revision, draftRevision }
    return result
  }

  private current(session: string) {
    if (!this.active || session !== this.active.session) throw Error('项目已切换，请重新打开')
    return this.active
  }
  directory(session: string) { return this.current(session).directory }
  reload(session: string) { return this.load(this.directory(session)) }

  async save(session: string, patches: unknown) {
    const { directory, draftRevision } = this.current(session)
    checkPatches(patches)
    const root = await draftRoot(this.home)
    const name = hash(directory) + '.json'
    const content = JSON.stringify({ revision: draftRevision, patches: patches.map(({ key, value }) => ({ key, value })) })
    await replace(root, name, content, async () => {
      this.current(session)
      try { await read(root, name) } catch (err) { if (!missing(err)) throw err }
    })
  }

  async export(session: string, patches: unknown): Promise<Project> {
    const { directory, revision, data } = this.current(session)
    const sheet = new Sheet(data)
    checkPatches(patches)
    sheet.edit(patches)
    if (!sheet.changes.length) throw Error('没有需要导出的修改')
    const output = sheet.serialize()
    const checkSource = async () => {
      this.current(session)
      const latest = await snapshot(directory)
      if (latest.revision !== revision) throw Error('项目文件已被外部修改，导出已取消。请重新载入后核对。')
    }
    await checkSource()
    await replace(directory, table, output, async raw => {
      parseTable(raw)
      await checkSource()
    })
    // Once rename succeeds, never report the operation as an uncommitted write.
    try {
      const after = await snapshot(directory)
      if (new Sheet(after.data).serialize() !== output) throw Error()
      const next = { directory, session: randomUUID(), data: after.data }
      this.active = { ...next, revision: after.revision, draftRevision: after.draftRevision }
      try {
        const root = await rootOf(join(this.home, 'drafts'))
        const name = hash(directory) + '.json'
        await read(root, name)
        await rm(await target(root, name))
      } catch (err) {
        if (!missing(err)) return { ...next, notice: '已导出，旧草稿清理失败。' }
      }
      return next
    } catch {
      throw Error('文件已替换，但回读核对失败。请重新载入后核对，勿重复导出。')
    }
  }
}
