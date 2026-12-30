import { createHash } from 'node:crypto'
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const name = 'balance-config'
const receipt = '.balance-install.json'
const stat = path => lstatSync(path, { throwIfNoEntry: false })

function bundle(root) {
  const files = {
    'SKILL.md': readFileSync(join(root, 'skills', name, 'SKILL.md'), 'utf8'),
    'assets/monsters.json': readFileSync(join(root, 'sample/data/monsters.json'), 'utf8'),
    'assets/monsters.schema.json': readFileSync(join(root, 'sample/tools/tables/schemas/monsters.schema.json'), 'utf8'),
  }
  const header = files['SKILL.md'].split(/^---\r?$/m)[1]
  const version = header?.match(/^  version: "([\d.]+)"\r?$/m)?.[1]
  if (!version || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version))
    throw Error('请在 SKILL.md 的 metadata.version 中指定 "主.次.修订" 版本号')
  return { files, version }
}

function fingerprint(files) {
  const entries = Object.keys(files).sort().map(key => [key, files[key].replaceAll('\r\n', '\n')])
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

function installed(dir) {
  if (!stat(dir)) return
  if (!stat(dir).isDirectory() || !stat(join(dir, receipt))?.isFile())
    throw Error(`同名路径未经 Balance 安装，请先检查并移走：${dir}`)
  const changed = '技能存在本地改动，请先备份并移走后再安装'
  const read = key => {
    const path = join(dir, key)
    const info = stat(path)
    if (!info?.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) throw Error(changed)
    return readFileSync(path, 'utf8')
  }
  // Automatic checks must never crawl arbitrary project files or follow links.
  if (readdirSync(dir).length !== 3 || !stat(join(dir, 'assets'))?.isDirectory()
    || readdirSync(join(dir, 'assets')).length !== 2) throw Error(changed)
  const files = {
    'SKILL.md': read('SKILL.md'),
    'assets/monsters.json': read('assets/monsters.json'),
    'assets/monsters.schema.json': read('assets/monsters.schema.json'),
  }
  let record
  try { record = JSON.parse(read(receipt)) }
  catch { throw Error('安装记录损坏，请检查 .balance-install.json') }
  if (record?.hash !== fingerprint(files) || typeof record.version !== 'string'
    || !/^\d+\.\d+\.\d+$/.test(record.version)) throw Error(changed)
  return record
}

function publish(dir, files, record, updating) {
  const temp = mkdtempSync(join(dirname(dir), '.balance-'))
  const next = join(temp, 'next')
  const old = join(temp, 'old')
  try {
    mkdirSync(join(next, 'assets'), { recursive: true })
    for (const [key, content] of Object.entries(files)) writeFileSync(join(next, key), content)
    writeFileSync(join(next, receipt), JSON.stringify(record, null, 2) + '\n')
    if (updating) renameSync(dir, old)
    try {
      renameSync(next, dir)
    } catch (err) {
      if (updating) renameSync(old, dir)
      throw err
    }
  } catch (err) {
    if (stat(old)) throw Error(`恢复失败，原技能保留在 ${old}。\n${err.message}`)
    rmSync(temp, { recursive: true, force: true })
    throw err
  }
  rmSync(temp, { recursive: true })
}

export function manageSkill(root, resources, apply = false) {
  const agents = join(root, '.agents')
  const skills = join(agents, 'skills')
  const dir = join(skills, name)
  const { files, version } = bundle(resources)
  const hash = fingerprint(files)
  const status = { dir, version, installed: null }
  try {
    if (!stat(root)?.isDirectory() || !stat(join(root, 'project.godot'))?.isFile())
      throw Error('请选择含 project.godot 的真实项目根目录')
    for (const path of [agents, skills]) {
      const info = stat(path)
      if (info && !info.isDirectory()) throw Error(`禁止使用链接或非目录路径：${path}`)
      if (!info && apply) mkdirSync(path)
    }
    const current = installed(dir)
    status.installed = current?.version ?? null
    if (current?.version === version) {
      if (current.hash !== hash) throw Error('同版本的技能内容不同，请检查来源并递增 metadata.version')
      return { ...status, state: 'current' }
    }
    if (current && current.version.localeCompare(version, 'en', { numeric: true }) > 0)
      return { ...status, state: 'newer' }
    if (!apply) return { ...status, state: current ? 'update' : 'missing' }
    publish(dir, files, { version, hash }, !!current)
    return { ...status, state: 'current', installed: version, previous: status.installed }
  } catch (err) {
    return { ...status, state: 'blocked', message: err.message }
  }
}
