import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import Ajv from 'ajv'
import { appendFile, copyFile, cp, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fixture } from './fixture'

const script = 'scripts/install-skill.mjs'
const source = 'skills/balance-config/SKILL.md'
const target = '.agents/skills/balance-config'

function run(root: string, expected: number, check = false, installer = resolve(script)) {
  const args = check ? [installer, '--check', root] : [installer, root]
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, expected, result.stderr + result.stdout)
  return result.stdout + result.stderr
}

test('检查不落盘，只安装通用说明与记录，同版本保持原文件', async t => {
  const { home } = await fixture(t)
  const root = join(home, '游戏 项目')
  await mkdir(root)
  await writeFile(join(root, 'project.godot'), '')
  run(root, 1, true)
  assert.deepEqual(await readdir(root), ['project.godot'])
  run(root, 0)
  assert.deepEqual((await readdir(root)).sort(), ['.agents', 'project.godot'])
  const dir = join(root, target)
  const before = await stat(dir)
  run(root, 0, true)
  run(root, 0)
  assert.equal((await stat(dir)).ino, before.ino)
  assert.deepEqual((await readdir(dir)).sort(), ['.balance-install.json', 'SKILL.md'])
  const guide = await readFile(join(dir, 'SKILL.md'), 'utf8')
  assert.doesNotMatch(guide, /monsters|怪物|assets\//)
  const examples = [...guide.matchAll(/```json\s+([\s\S]*?)```/g)].map(match => match[1])
  for (const table of ['items', 'levels']) {
    const [data, schema] = examples.map(example => JSON.parse(example.replaceAll('<table>', table)
      .replaceAll('<row_id>', 'first').replaceAll('<field>', 'value')))
    const validate = new Ajv().compile(schema)
    const invalid = { ...data, [table]: { first: { value: '1' } } }
    assert.ok(validate(data))
    assert.equal(validate(invalid), false)
  }
})

test('升级 1.0.0 时只移除旧技能自带的模板，保留项目数据并保护修改过的模板', async t => {
  const { project, file } = await fixture(t)
  const root = project.directory
  const dir = join(root, target)
  const original = await readFile(file, 'utf8')
  const legacy = [
    ['SKILL.md', '---\nmetadata:\n  version: "1.0.0"\n---\n'],
    ['assets/monsters.json', '{}'],
    ['assets/monsters.schema.json', '{}'],
  ]
  await mkdir(join(dir, 'assets'), { recursive: true })
  for (const [key, value] of legacy) await writeFile(join(dir, key), value)
  const hash = createHash('sha256').update(JSON.stringify(legacy)).digest('hex')
  await writeFile(join(dir, '.balance-install.json'), JSON.stringify({ version: '1.0.0', hash }))
  run(root, 1, true)
  const asset = join(dir, 'assets/monsters.json')
  await appendFile(asset, ' ')
  assert.match(run(root, 2), /本地改动/)
  assert.equal(await readFile(asset, 'utf8'), '{} ')
  await writeFile(asset, '{}')
  run(root, 0)
  assert.deepEqual((await readdir(dir)).sort(), ['.balance-install.json', 'SKILL.md'])
  assert.equal(await readFile(join(dir, 'SKILL.md'), 'utf8'), await readFile(source, 'utf8'))
  assert.equal(await readFile(file, 'utf8'), original)
  run(root, 0, true)
})

test('按数值比较版本，拒绝降级和未升版的内容变化，保护本地修改', async t => {
  const { home, project, file } = await fixture(t)
  const root = project.directory
  const installer = join(home, script)
  await mkdir(join(home, 'scripts'))
  await copyFile(script, installer)
  await copyFile('scripts/skill.mjs', join(home, 'scripts/skill.mjs'))
  await cp('skills/balance-config', join(home, 'skills/balance-config'), { recursive: true })
  const template = await readFile(source, 'utf8')
  const version = (v: string) => writeFile(join(home, source), template.replace(/version: "[\d.]+"/, `version: "${v}"`))
  const installed = join(root, target, 'SKILL.md')
  await writeFile(file, '游戏中未完成的修改')
  await version('1.9.0')
  run(root, 0, false, installer)
  await appendFile(join(home, source), '\n更新说明')
  assert.match(run(root, 2, false, installer), /同版本/)
  await version('1.10.0')
  run(root, 1, true, installer)
  assert.match(await readFile(installed, 'utf8'), /1\.9\.0/)
  run(root, 0, false, installer)
  assert.match(await readFile(installed, 'utf8'), /1\.10\.0/)
  await version('1.9.0')
  assert.match(run(root, 2, false, installer), /拒绝降级/)
  await version('2.0.0')
  await appendFile(installed, '项目备注')
  assert.match(run(root, 2, false, installer), /本地改动/)
  assert.match(await readFile(installed, 'utf8'), /项目备注$/)
  assert.equal(await readFile(file, 'utf8'), '游戏中未完成的修改')
})

test('拒绝错误根目录、链接和同名的非托管技能', async t => {
  const { home, project } = await fixture(t)
  const root = project.directory
  assert.match(run(home, 2), /project\.godot/)
  await mkdir(join(root, target), { recursive: true })
  const custom = join(root, target, 'SKILL.md')
  await writeFile(custom, '自定义技能')
  assert.match(run(root, 2), /同名路径/)
  assert.equal(await readFile(custom, 'utf8'), '自定义技能')
  const other = join(home, 'other')
  await mkdir(other)
  await writeFile(join(other, 'project.godot'), '')
  await symlink(root, join(other, '.agents'), 'junction')
  assert.match(run(other, 2), /链接/)
  assert.ok(!(await readdir(root)).includes('skills'))
})
