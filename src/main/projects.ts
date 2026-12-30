import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { checkPatches, Sheet, type GameData } from '../shared/table'
import { git, modifiedTables } from './git'
import type { Project, TableEntry } from '../shared/project'
import { loadIcons } from './icons'
import { describe } from './schema'
import { previousRules, originalId } from './legacy'

const marker = 'project.godot'
const historyFile = 'recent-projects.json'
const recentLimit = 10
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

// JSON.parse may round a long literal before validation. Compare decimal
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
      throw Error(`数值表字段 ${key} 无法精确读取，请减少有效位数`)
    return value
  })
  return data as GameData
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

const schemaDir = 'tools/tables/schemas'
const rulesPath = (id: string) => `${schemaDir}/${id}.schema.json`
const tablePath = (id: string) => `data/${id}.json`

async function snapshot(root: string, id: string) {
  const godot = await read(root, marker)
  const rules = await read(root, rulesPath(id))
  const parsedRules = JSON.parse(rules)
  if (parsedRules?.type !== 'object') throw Error('结构不兼容，根节点必须为 object')
  const raw = await read(root, tablePath(id))
  const data = parseTable(raw)
  try {
    const { definition, icons, baseRules, legacy } = describe(id, parsedRules, data)
    new Sheet(data, definition).serialize()
    const revision = hash(JSON.stringify([godot, rules, raw]))
    const draftRevision = hash(JSON.stringify([godot, baseRules, raw]))
    const matchesDraft = (saved: unknown) => saved === draftRevision || saved === revision
      || (legacy && saved === hash(JSON.stringify([godot, previousRules, raw])))
    return { data, definition, revision, draftRevision, icons, matchesDraft, raw }
  } catch (error) {
    throw Error('结构或数值规则错误，' + (error as Error).message)
  }
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>

function pending(sheet: Sheet, revision: string) {
  const changes = sheet.changes
  return changes.length ? { revision, changes, errors: sheet.errors.size } : undefined
}

async function entry(root: string, source: Snapshot, home?: string) {
  const { definition, data, revision, matchesDraft } = source
  const { id, title, rows } = definition
  const table: TableEntry = { id, title, count: rows.length }
  if (!home) return table
  try {
    const draft = JSON.parse(await read(await rootOf(join(home, 'drafts')), draftName(root, id)))
    checkPatches(draft.patches, definition.fields)
    if (matchesDraft(draft.revision)) {
      const sheet = new Sheet(data, definition)
      sheet.edit(draft.patches)
      table.pending = pending(sheet, revision)
    } else if (draft.patches.length) table.notice = '源文件已变化，旧草稿未自动载入。再次保存将替换旧草稿。'
  } catch (err) {
    if (!missing(err)) table.notice = '本机草稿无法读取，已打开源文件。'
  }
  return table
}

async function discover(root: string, preferred?: string, home?: string) {
  let files: string[]
  try {
    await read(root, marker)
    files = await readdir(dirname(await target(root, schemaDir + '/_')))
  } catch (err) {
    if (!missing(err)) throw err
    if ((err as NodeJS.ErrnoException).path === join(root, marker)) throw Error('请选择包含 project.godot 的项目根目录')
    throw Error('项目尚未接入，请检查 ' + schemaDir)
  }
  const tables: TableEntry[] = []
  let active: Snapshot | undefined
  for (const file of files.sort()) {
    if (!file.endsWith('.schema.json')) continue
    const id = file.slice(0, -'.schema.json'.length)
    try {
      if (!id || id === 'schema_version' || /[\\/:\x00-\x1f]/.test(id) || /^\.+$/.test(id))
        throw Error('无效表名')
      const item = await snapshot(root, id)
      tables.push(await entry(root, item, home))
      if (!active || id === preferred) active = item
    } catch (err) {
      const error = missing(err) ? '项目尚未接入，缺少 ' + tablePath(id)
        : err instanceof SyntaxError ? 'JSON 格式错误' : (err as Error).message
      tables.push({ id, title: id, count: 0, error })
    }
  }
  const errors = tables.filter(item => item.error).map(item => item.id + '：' + item.error).join('；')
  if (!active) throw Error(errors || '项目尚未接入，未找到 *.schema.json')
  return { ...active, tables }
}

// Keep existing single-table drafts reachable after upgrading.
const draftName = (root: string, id: string) =>
  hash(id === originalId ? root : JSON.stringify([root, id])) + '.json'

async function replace(root: string, name: string, content: string, beforeCommit: (raw: string) => Promise<void>) {
  const temp = name + '.' + randomUUID() + '.tmp'
  const path = await target(root, temp)
  const destination = await target(root, name)
  const mode = name.startsWith('data/') ? (await lstat(destination).catch(err => {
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

type Session = Pick<Project, 'directory' | 'session' | 'data' | 'definition' | 'tables'> & {
  revision: string; draftRevision: string
  commitRevision?: string
}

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
      const { tables } = await discover(template)
      // A first launch creates a private copy. Never refill a missing file on reopen.
      const staging = join(home, 'sample-' + randomUUID())
      await mkdir(staging)
      try {
        for (const name of [marker, ...tables.filter(t => !t.error).flatMap(t => [rulesPath(t.id), tablePath(t.id)])]) {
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

  private async load(directory: string, preferred?: string, catalog?: TableEntry[]): Promise<Project> {
    const root = await rootOf(directory)
    let source: Snapshot
    let tables: TableEntry[]
    if (catalog && preferred) {
      source = await snapshot(root, preferred)
      const updated = await entry(root, source, this.home)
      tables = catalog.map(t => t.id === preferred ? updated : t)
    } else {
      const scanned = await discover(root, preferred, this.home)
      source = scanned
      tables = scanned.tables
    }
    const { data, revision, draftRevision, icons, definition } = source
    const result: Project = { directory: root, session: randomUUID(), data, definition, tables }
    if (icons.size) result.icons = await loadIcons(icons, name => readBytes(root, name))
    const active = tables.find(t => t.id === definition.id)!
    result.draft = active.pending?.changes.map(({ key, value }) => ({ key, value }))
    result.notice = active.notice
    this.active = { directory: root, session: result.session, data, revision, draftRevision, definition, tables }
    return result
  }

  private current(session: string) {
    if (!this.active || session !== this.active.session) throw Error('项目已切换，请重新打开')
    return this.active
  }
  directory(session: string) { return this.current(session).directory }
  reload(session: string) {
    const current = this.current(session)
    return this.load(current.directory, current.definition.id)
  }
  switchTable(session: string, id: string) {
    const current = this.current(session)
    if (!current.tables.some(t => t.id === id && !t.error)) throw Error('未识别的表')
    return this.load(current.directory, id, current.tables)
  }

  async save(session: string, patches: unknown) {
    const current = this.current(session)
    const { directory, draftRevision, definition } = current
    checkPatches(patches, definition.fields)
    const root = await draftRoot(this.home)
    const name = draftName(directory, definition.id)
    const content = JSON.stringify({ revision: draftRevision, patches: patches.map(({ key, value }) => ({ key, value })) })
    await replace(root, name, content, async () => {
      this.current(session)
      try { await read(root, name) } catch (err) { if (!missing(err)) throw err }
    })
    const sheet = new Sheet(current.data, definition)
    sheet.edit(patches)
    current.tables = current.tables.map(t => t.id === definition.id
      ? { ...t, pending: pending(sheet, current.revision), notice: undefined } : t)
  }

  async export(session: string, patches: unknown): Promise<Project> {
    const current = this.current(session)
    const { directory, definition, tables } = current
    checkPatches(patches, definition.fields)
    const batch: { id: string; original: string; output: string; revision: string }[] = []
    const checkSource = async (id: string, revision: string) => {
      this.current(session)
      const latest = await snapshot(directory, id)
      if (latest.revision !== revision) throw Error(`${id} 文件已被外部修改，导出已取消。请重新载入后核对。`)
      return latest
    }

    // The live editor supersedes its last saved draft, including an undo to zero changes.
    for (const table of tables) {
      const active = table.id === definition.id
      const edits = active ? patches : table.pending?.changes
      if (!edits?.length) continue
      const revision = active ? current.revision : table.pending!.revision
      const source = await checkSource(table.id, revision)
      const sheet = new Sheet(source.data, source.definition)
      sheet.edit(edits)
      if (!sheet.changes.length) continue
      try {
        batch.push({ id: table.id, original: source.raw, output: sheet.serialize(), revision })
      } catch (err) { throw Error(`${table.id}：${(err as Error).message}`) }
    }
    if (!batch.length) throw Error('没有需要导出的修改')

    const written: typeof batch = []
    let active = current
    try {
      for (const item of batch) {
        const { id, output, revision } = item
        await replace(directory, tablePath(id), output, async raw => {
          const source = await checkSource(id, revision)
          new Sheet(parseTable(raw), source.definition).serialize()
        })
        written.push(item)
      }
      for (const { id, output } of written) {
        const after = await snapshot(directory, id)
        if (after.raw !== output) throw Error(`${id} 回读核对失败`)
        if (id === definition.id) active = { ...current, data: after.data,
          revision: after.revision, draftRevision: after.draftRevision }
      }
    } catch (err) {
      const failed = []
      for (const { id, original, output } of written.reverse()) {
        const path = tablePath(id)
        try {
          await replace(directory, path, original, async () => {
            if (await read(directory, path) !== output) throw Error('文件已变化')
          })
        } catch { failed.push(path) }
      }
      if (failed.length) throw Error(`导出失败，无法回滚 ${failed.join('、')}，请重新载入核对。`)
      throw err
    }

    const cleared = new Set(batch.map(item => item.id))
    if (tables.find(t => t.id === definition.id)?.pending) cleared.add(definition.id)
    const next = { directory, session: randomUUID(), data: active.data, definition,
      tables: tables.map(t => cleared.has(t.id) ? { ...t, pending: undefined, notice: undefined } : t) }
    this.active = { ...active, ...next }
    let notice: string | undefined
    for (const id of cleared) {
      try {
        const root = await rootOf(join(this.home, 'drafts'))
        const name = draftName(directory, id)
        await read(root, name)
        await rm(await target(root, name))
      } catch (err) {
        if (!missing(err)) notice = '已导出，旧草稿清理失败。'
      }
    }
    return { ...next, notice }
  }

  private async commitState({ directory, tables }: Session) {
    await read(directory, marker)
    const paths = tables.filter(t => !t.error).map(t => tablePath(t.id))
    const { branch, head, files } = await modifiedTables(directory, paths)
    const hashes = []
    for (const file of files) hashes.push(hash(await read(directory, file)))
    return { branch, files, revision: hash(JSON.stringify([branch, head, files, hashes])) }
  }

  async previewCommit(session: string) {
    const current = this.current(session)
    const { branch, files, revision } = await this.commitState(current)
    current.commitRevision = revision
    return { branch, files }
  }

  async commit(session: string, message: unknown) {
    const current = this.current(session)
    if (typeof message !== 'string' || !message.trim() || message.includes('\0')) throw Error('请输入提交信息')
    const { files, revision } = await this.commitState(current)
    if (this.current(session).commitRevision !== revision) throw Error('分支或数值文件已变化，请重新核对提交。')
    current.commitRevision = undefined
    await git(current.directory, 'commit', '--only', '-m', message.trim(), '--', ...files)
  }
}
