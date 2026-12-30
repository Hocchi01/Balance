import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { describe } from '../src/main/schema'
import { previousRules } from '../src/main/legacy'
import { dirname, join, resolve } from 'node:path'
import { Projects } from '../src/main/projects'
import { Sheet, columnsFor as getColumns, issue, type Values } from '../src/shared/table'
import data from '../sample/data/monsters.json'
import { addTable, fixture, initRepo, png, setIcons } from './fixture'

import schema from '../sample/tools/tables/schemas/monsters.schema.json'
const { definition } = describe('monsters', structuredClone(schema), data)
const { fields, groups, rows } = definition
const columnsFor = (group: string) => getColumns(group, fields)
const sheet = () => new Sheet(data, definition)
const field = (key: string) => fields.find(f => f.key === key)!
const warden = [
  { key: 'warden_health', value: '80' },
  { key: 'warden_damage', value: '25' },
  { key: 'warden_speed', value: '95' },
]

test('重启后从最近项目恢复草稿，移除记录不影响项目和草稿', async t => {
  const { home, projects, project } = await fixture(t)
  await projects.reload(project.session)
  assert.deepEqual(await projects.recent(), [])
  const root = join(home, '游戏 A')
  await fs.cp(project.directory, root, { recursive: true })
  const opened = await projects.select(root)
  await projects.save(opened.session, warden)
  const restarted = new Projects(home, resolve('sample'))
  const paths = await restarted.recent()
  assert.deepEqual(paths, [opened.directory])
  assert.deepEqual((await restarted.openRecent(paths[0])).draft, warden)
  await assert.rejects(restarted.openRecent(project.directory), /最近项目记录/)
  assert.deepEqual(await restarted.forget(paths[0]), [])
  await assert.rejects(restarted.openRecent(paths[0]), /最近项目记录/)
  assert.deepEqual((await restarted.select(root)).draft, warden)
})

test('最近项目去重、排序、限制数量，失效目录和异常历史不影响手动打开', async t => {
  const { home, projects, project } = await fixture(t)
  const paths = []
  for (let i = 0; i < 11; i++) {
    const root = join(home, 'game-' + i)
    await fs.cp(project.directory, root, { recursive: true })
    paths.unshift((await projects.select(root)).directory)
  }
  assert.deepEqual(await projects.recent(), paths.slice(0, 10))
  await projects.openRecent(paths[1])
  await projects.openSample()
  await fs.rename(paths[1], join(home, 'moved'))
  await assert.rejects(projects.openRecent(paths[1]))
  await assert.rejects(projects.select(home))
  assert.deepEqual(await projects.recent(), [paths[1], paths[0], ...paths.slice(2, 10)])
  await fs.writeFile(join(home, 'recent-projects.json'), '{')
  assert.deepEqual(await projects.recent(), [])
  await projects.select(paths[0])
  assert.deepEqual(await projects.recent(), [paths[0]])
})

test('任意表名、重复映射、草稿隔离和跨表导出，无默认表也可打开', async t => {
  const { home, project, projects } = await fixture(t)
  const root = join(home, 'custom')
  await fs.mkdir(join(root, 'data'), { recursive: true })
  await fs.mkdir(join(root, 'tools/tables/schemas'), { recursive: true })
  await fs.copyFile(join(project.directory, 'project.godot'), join(root, 'project.godot'))
  const first = await addTable(root, 'items')
  const a = await projects.select(root)
  assert.deepEqual(a.tables.map(t => t.id), ['items'])
  const [rate, cap, other] = a.definition.fields
  assert.equal(rate.gameKey, other.gameKey)
  assert.notEqual(rate.key, other.key)
  assert.ok(issue(rate, '-1.05'))
  assert.ok(issue(rate, '0.07'))
  assert.ok(issue(cap, '9'))
  const edits = new Sheet(a.data, a.definition)
  edits.multiply([rate], '1.5')
  assert.equal(edits.value(rate), '-0.25')
  assert.equal(edits.value(other), '1')
  await projects.save(a.session, edits.patches)
  const second = await addTable(root, 'upgrades')
  await fs.writeFile(join(root, 'tools/tables/schemas/missing.schema.json'), await fs.readFile(first.schemaFile, 'utf8'))
  const scanned = await projects.reload(a.session)
  assert.deepEqual(scanned.tables.map(t => t.id), ['items', 'missing', 'upgrades'])
  assert.match(scanned.tables[1].error!, /缺少/)
  await assert.rejects(async () => projects.switchTable(scanned.session, '../items'), /未识别/)
  const b = await projects.switchTable(scanned.session, 'upgrades')
  assert.equal(b.draft, undefined)
  await assert.rejects(projects.save(a.session, edits.patches), /切换/)
  await assert.rejects(projects.export(b.session, [{ key: rate.key, value: '3' }]), /不得超过/)
  const patches = [{ key: rate.key, value: '0.2' }]
  await projects.save(b.session, patches)
  const back = await projects.switchTable(b.session, 'items')
  assert.deepEqual(back.draft, edits.patches)
  const result = await projects.export(back.session, back.draft)
  assert.deepEqual(JSON.parse(await fs.readFile(first.dataFile, 'utf8')), {
    schema_version: 3, items: { a: { rate: -0.25, cap: 2 }, b: { rate: 1, cap: 5 } },
  })
  assert.equal(JSON.parse(await fs.readFile(second.dataFile, 'utf8')).upgrades.a.rate, 0.2)
  const again = await projects.switchTable(result.session, 'upgrades')
  assert.equal(again.draft, undefined)
  assert.ok(again.tables.every(t => !t.pending))
  await fs.appendFile(second.schemaFile, ' ')
  await assert.rejects(projects.export(again.session, patches), /外部修改/)
})

test('重启后可从未编辑的表导出其他草稿，无效值和外部变更阻止整批写入', async t => {
  const { projects, project, file, home } = await fixture(t)
  const root = project.directory
  const extra = await addTable(root, 'rates')
  await addTable(root, 'untouched')
  const original = await fs.readFile(file)
  await projects.save(project.session, warden)
  const a = await projects.reload(project.session)
  const b = await projects.switchTable(a.session, 'rates')
  const key = b.definition.fields[0].key
  await projects.save(b.session, [{ key, value: '3' }])
  const restarted = new Projects(home, resolve('sample'))
  const restored = await restarted.openSample()
  const c = await restarted.switchTable(restored.session, 'untouched')
  await assert.rejects(restarted.export(c.session, []), /rates.*不得超过/)
  assert.deepEqual(await fs.readFile(file), original)
  const edit = await restarted.switchTable(c.session, 'rates')
  await restarted.save(edit.session, [{ key, value: '0.5' }])
  const clean = await restarted.switchTable(edit.session, 'untouched')
  const raw = await fs.readFile(extra.dataFile)
  await fs.appendFile(extra.dataFile, ' ')
  await assert.rejects(restarted.export(clean.session, []), /rates.*外部修改/)
  assert.deepEqual(await fs.readFile(file), original)
  await fs.writeFile(extra.dataFile, raw)
  const result = await restarted.export(clean.session, [])
  assert.equal(result.definition.id, 'untouched')
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).monsters.warden.health, 80)
  assert.equal(JSON.parse(await fs.readFile(extra.dataFile, 'utf8')).rates.a.rate, 0.5)
  assert.ok((await restarted.openSample()).tables.every(t => !t.pending))
})

test('第二张表写入失败时回滚首表并保留草稿', async t => {
  const { projects, project, file } = await fixture(t)
  const extra = await addTable(project.directory, 'rates')
  const original = await fs.readFile(file)
  await projects.save(project.session, warden)
  const a = await projects.reload(project.session)
  const b = await projects.switchTable(a.session, 'rates')
  const rename = fs.rename
  t.mock.method(fs, 'rename', async (...args: Parameters<typeof rename>) => {
    if (args[1] === extra.dataFile) throw Error('第二张表替换失败')
    return rename(...args)
  })
  await assert.rejects(projects.export(b.session, [{ key: b.definition.fields[0].key, value: '0' }]), /替换失败/)
  assert.deepEqual(await fs.readFile(file), original)
  assert.deepEqual((await projects.openSample()).draft, warden)
})

test('Git 提交仅包含当前项目识别的数值文件，保留其他暂存内容并复核预览', async t => {
  const { home, projects, project, file } = await fixture(t)
  const extra = await addTable(project.directory, 'item [1]')
  const other = join(project.directory, 'data/other.json')
  await fs.writeFile(other, '{}')
  const git = initRepo(home)
  const { session } = await projects.reload(project.session)
  await assert.rejects(projects.previewCommit(session), /没有可提交/)
  await fs.appendFile(other, ' ')
  git('add', 'Balance Sample/data/other.json')
  await fs.appendFile(file, ' ')
  await fs.appendFile(extra.dataFile, ' ')
  assert.deepEqual(await projects.previewCommit(session), {
    branch: 'main', files: ['data/item [1].json', 'data/monsters.json'],
  })
  await assert.rejects(projects.commit(session, ' '), /请输入/)
  await fs.appendFile(file, ' ')
  await assert.rejects(projects.commit(session, 'data balance'), /重新核对/)
  await projects.previewCommit(session)
  const message = '调整数值 "测试" $(echo 123)'
  await projects.commit(session, message)
  assert.equal(git('log', '-1', '--format=%s'), message)
  assert.equal(git('diff', '--cached', '--name-only'), 'Balance Sample/data/other.json')
  assert.equal(git('diff', '--name-only', 'HEAD~', 'HEAD'), 'Balance Sample/data/item [1].json\nBalance Sample/data/monsters.json')
  await fs.appendFile(file, ' ')
  git('add', 'Balance Sample/data/monsters.json')
  await fs.appendFile(file, ' ')
  await assert.rejects(projects.previewCommit(session), /部分暂存/)
})

test('与独立样例同名的自定义表按自身规则解析，保留原始行图标', async t => {
  const { project } = await fixture(t)
  const { schemaFile, dataFile } = await addTable(project.directory, 'monsters')
  const rules = JSON.parse(await fs.readFile(schemaFile, 'utf8'))
  const icon = { source: 'res://a.png' }
  rules.properties.monsters.properties.a['x-icon'] = icon
  const parsed = describe('monsters', rules, JSON.parse(await fs.readFile(dataFile, 'utf8')))
  assert.equal(parsed.legacy, false)
  assert.deepEqual(parsed.icons.get('a'), icon)
  assert.deepEqual(rules.properties.monsters.properties.a['x-icon'], icon)
  assert.equal(parsed.definition.fields.length, 4)
  assert.equal(issue(parsed.definition.fields[0], '-1'), '')
})

test('五个视图恰好覆盖 33 个数值，键、类型、单位与只读位置正确', () => {
  const visible = groups.flatMap(group => columnsFor(group).flatMap(c => [...c.cells.values()]))
  assert.equal(visible.length, 33)
  assert.equal(new Set(visible.map(f => f.key)).size, 33)
  assert.deepEqual(rows.map(r => visible.filter(f => f.id === r.id).length), [8, 5, 5, 11, 4])
  assert.deepEqual(fields.filter(f => f.integer).map(f => f.key),
    ['hop_distance', 'hop_height', 'mushroom_hop_distance', 'mushroom_hop_height'])
  assert.equal(field('king_range').id, 'slime_king')
  assert.equal(field('crab_speed').label, '巡逻速度')
  assert.equal(field('mushroom_speed').group, '吐弹')
  assert.equal(field('mushroom_cooldown').unit, '战斗秒')
  assert.equal(columnsFor('基础属性')[2].cells.get('slime_king'), undefined)
  assert.deepEqual(JSON.parse(sheet().serialize()), data)
})

test('33 项仅区分正数和非负数，保留整数和两位小数规则', () => {
  const zeroAllowed = new Set([
    'slime_damage', 'hop_height', 'warden_damage', 'warden_speed', 'crab_damage', 'crab_speed',
    'mushroom_damage', 'mushroom_hold', 'mushroom_hop_height', 'king_damage',
  ])
  for (const f of fields) {
    assert.equal(f.sign, zeroAllowed.has(f.key) ? 'nonnegative' : 'positive', f.key)
    assert.equal(issue(f, '0') === '', zeroAllowed.has(f.key), f.key)
    assert.equal(issue(f, f.integer ? '1' : '0.01'), '')
    assert.equal(issue(f, f.integer ? '999999' : '1234567890.12'), '')
    for (const invalid of ['', ' ', '2.345', '1e1', 'NaN', '-1', '.8', '1.', '9007199254740993']) {
      assert.ok(issue(f, invalid), f.key)
    }
    if (f.integer) assert.ok(issue(f, '12.0'))
  }
  const s = sheet()
  s.edit([{ key: 'warden_health', value: '060.00' }])
  assert.equal(s.canUndo, false)
  s.edit([{ key: 'warden_health', value: '60.001' }])
  assert.throws(() => s.serialize(), /两位小数/)
})

test('矩形粘贴为一次事务，非法、越界、只读、伪造 ID 不产生部分修改', () => {
  const s = sheet()
  const targets = rows.map(r => columnsFor('基础属性').map(c => c.cells.get(r.id)))
  for (const invalid of ['15\t0.012', '15\t', '1\t2\r\n5', '15\t6\t1\t1', '0', '10\t=1+2']) {
    assert.throws(() => s.paste(invalid, targets))
  }
  assert.throws(() => s.paste('15\t6\t1', targets.slice(-1)), /只读/)
  assert.throws(() => s.edit([...warden, { key: 'id', value: '3' }]))
  assert.throws(() => s.edit([...warden, warden[0]]))
  assert.equal(s.canUndo, false)
  s.paste('15\t12\r\n80\t25\r\n', targets)
  assert.equal(s.changes.length, 4)
  s.undo()
  assert.deepEqual(s.patches, [])
  s.redo()
  assert.equal(s.value(field('warden_damage')), '25')
  s.restore([field('warden_health'), field('warden_damage')])
  assert.equal(s.changes.length, 2)
  s.undo()
  s.edit([{ key: 'warden_damage', value: '22' }])
  assert.equal(s.canRedo, false)
})

test('倍率可超过旧上限，一次撤销，正数舍入为零时拦截导出', () => {
  const s = sheet()
  const selection = [field('warden_damage'), field('hop_distance'), field('hop_air')]
  s.multiply(selection, '1.1')
  assert.deepEqual(selection.map(f => s.value(f)), ['22', '70', '0.26'])
  s.undo()
  assert.equal(s.changes.length, 0)
  assert.throws(() => s.multiply(selection, '0'))
  s.multiply(selection, '10')
  assert.deepEqual(selection.map(f => s.value(f)), ['200', '640', '2.4'])
  assert.doesNotThrow(() => s.serialize())
  s.multiply(selection, '0.0001')
  assert.equal(s.value(field('warden_damage')), '0.02')
  assert.throws(() => s.serialize(), /正数/)
})

test('石像鬼仅改三个目标，草稿重启恢复，导出顺序稳定、回读一致、清理草稿', async t => {
  const { projects, project, home, file } = await fixture(t)
  const original = await fs.readFile(file, 'utf8')
  await projects.save(project.session, warden)
  assert.equal(await fs.readFile(file, 'utf8'), original)
  const reopened = new Projects(home, resolve('sample'))
  const restored = await reopened.openSample()
  assert.deepEqual(restored.draft, warden)
  const result = await reopened.export(restored.session, restored.draft)
  const expected = JSON.parse(original)
  Object.assign(expected.monsters.warden, { health: 80, damage: 25, speed: 95 })
  assert.deepEqual(result.data, expected)
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(expected, null, 2) + '\n')
  assert.equal((await reopened.openSample()).draft, undefined)
  assert.equal(await fs.readFile(resolve('sample/data/monsters.json'), 'utf8'), original)
})

test('类型、必填、整数、精度、正负号、非法关联都可存草稿，主进程拒绝导出', async t => {
  const { projects, project, file } = await fixture(t)
  const original = await fs.readFile(file)
  let session = project.session
  for (const [key, value] of [
    ['mushroom_hold', '251'], ['mushroom_range', '143'], ['warden_damage', '文字'],
    ['warden_damage', ''], ['hop_height', '10.0'], ['slime_cooldown', '0.099'], ['king_damage', '-1'], ['king_health', '0'], ['hop_distance', '0'],
  ]) {
    const patch = [{ key, value }]
    await projects.save(session, patch)
    const restored = await projects.reload(session)
    session = restored.session
    assert.deepEqual(restored.draft, patch)
    await assert.rejects(projects.export(session, patch), key.startsWith('mushroom') ? /停步距离/ : /必填|整数|小数/)
    assert.deepEqual(await fs.readFile(file), original)
  }
  await assert.rejects(projects.export(session, [{ key: '../data', value: '42' }]), /非法字段/)
  const valid = await projects.export(session, [{ key: 'mushroom_hold', value: '250' }, { key: 'hop_air', value: '0.29' }])
  assert.equal((valid.data.monsters as Values).slime.hop_air, 0.29)
})

test('相同内容的两个不同目录隔离草稿，旧会话失效', async t => {
  const { projects, project, home } = await fixture(t)
  const other = join(home, 'other')
  await fs.cp(project.directory, other, { recursive: true })
  await projects.save(project.session, warden)
  const b = await projects.select(other)
  assert.equal(b.draft, undefined)
  await assert.rejects(projects.export(project.session, warden), /已切换/)
  await projects.save(b.session, [warden[0]])
  assert.deepEqual((await projects.openSample()).draft, warden)
})

test('外部修改数据、结构或项目标记阻断导出，过期草稿不静默覆盖', async t => {
  const { project, file, projects } = await fixture(t)
  await projects.save(project.session, warden)
  for (const name of ['project.godot', 'tools/tables/schemas/monsters.schema.json', 'data/monsters.json']) {
    const path = join(project.directory, name)
    const original = await fs.readFile(path, 'utf8')
    await fs.appendFile(path, '\n')
    await assert.rejects(projects.export(project.session, warden), /外部修改/)
    assert.equal(await fs.readFile(path, 'utf8'), original + '\n')
    if (file !== path) await fs.writeFile(path, original)
  }
  const after = await projects.openSample()
  assert.equal(after.draft, undefined)
  assert.match(after.notice!, /旧草稿/)
})

test('原子替换失败时保留原文件和草稿，清理临时文件', async t => {
  const { projects, project, file } = await fixture(t)
  await projects.save(project.session, warden)
  const original = await fs.readFile(file)
  t.mock.method(fs, 'rename', async () => { throw Error('模拟磁盘替换失败') })
  await assert.rejects(projects.export(project.session, warden), /模拟磁盘替换失败/)
  assert.deepEqual(await fs.readFile(file), original)
  assert.deepEqual(await fs.readdir(dirname(file)), ['monsters.json'])
  assert.deepEqual((await projects.openSample()).draft, warden)
})

test('写临时文件期间发生外部修改，替换前再次拒绝', async t => {
  const { projects, project, file } = await fixture(t)
  const original = await fs.readFile(file, 'utf8')
  const open = fs.open
  t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    if (args[1] === 'wx' && String(args[0]).endsWith('.tmp')) await fs.appendFile(file, '  ')
    return open(...args)
  })
  await assert.rejects(projects.export(project.session, warden), /外部修改/)
  assert.equal(await fs.readFile(file, 'utf8'), original + '  ')
  assert.deepEqual(await fs.readdir(dirname(file)), ['monsters.json'])
})

test('拒绝文件、目录链接和硬链接，不能把输出重定向到其他文件', async t => {
  const { projects, project, file, home } = await fixture(t)
  const outside = join(home, 'outside')
  const bytes = await fs.readFile(file)
  await fs.rename(file, outside)
  await fs.symlink(outside, file)
  await assert.rejects(projects.export(project.session, warden), /链接/)
  await fs.unlink(file)
  await fs.link(outside, file)
  await assert.rejects(projects.export(project.session, warden), /链接/)
  await fs.unlink(file)
  await fs.rmdir(dirname(file))
  await fs.symlink(home, dirname(file), 'dir')
  await assert.rejects(projects.export(project.session, warden), /链接/)
  assert.deepEqual(await fs.readFile(outside), bytes)
})

test('非项目、未接入、缺字段、未知字段、非法版本和不兼容结构均拒绝，打开不会修补文件', async t => {
  const { projects, project, home, file } = await fixture(t)
  await assert.rejects(projects.select(home), /project.godot/)
  const cases = [structuredClone(data), structuredClone(data), structuredClone(data)]
  Reflect.deleteProperty(cases[0].monsters.warden, 'health')
  Object.assign(cases[1].monsters, { unknown: {} })
  cases[2].schema_version = 2
  for (const doc of cases) {
    await fs.writeFile(file, JSON.stringify(doc))
    await assert.rejects(projects.openSample(), /数值规则/)
  }
  await fs.rm(file)
  await assert.rejects(projects.openSample(), /尚未接入/)
  await assert.rejects(fs.stat(file))
  await fs.writeFile(join(project.directory, 'tools/tables/schemas/monsters.schema.json'), '{}')
  await assert.rejects(projects.openSample(), /不兼容/)
})

test('回读临时文件发现内容异常时保持原文件完整', async t => {
  const { projects, project, file } = await fixture(t)
  const original = await fs.readFile(file)
  const open = fs.open
  t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    if (args[1] !== 'wx' && String(args[0]).endsWith('.tmp')) await fs.writeFile(String(args[0]), '{}')
    return open(...args)
  })
  await assert.rejects(projects.export(project.session, warden), /写入校验失败/)
  assert.deepEqual(await fs.readFile(file), original)
  assert.deepEqual(await fs.readdir(dirname(file)), ['monsters.json'])
})

test('新增头像可恢复旧草稿，导出不改 schema 或素材，按新数值规则校验并拒绝错位注解', async t => {
  const { projects, project } = await fixture(t)
  const dir = project.directory
  const file = join(dir, 'image.png')
  await fs.writeFile(file, png)
  await projects.save(project.session, warden)
  const source = 'res://image.png'
  const path = await setIcons(dir, { warden: { source, region: [2, 0, 2, 2] }, slime: { source } })
  const raw = await fs.readFile(path, 'utf8')
  await assert.rejects(projects.export(project.session, warden), /外部修改/)
  const restored = await projects.reload(project.session)
  assert.deepEqual(restored.draft, warden)
  assert.deepEqual(restored.icons?.slime.region, [0, 0, 4, 2])
  assert.deepEqual(restored.icons?.warden.region, [2, 0, 2, 2])
  assert.equal(restored.icons?.slime.src, 'data:image/png;base64,' + png.toString('base64'))
  await projects.export(restored.session, warden)
  assert.equal(await fs.readFile(path, 'utf8'), raw)
  assert.deepEqual(await fs.readFile(file), png)
  const altered = JSON.parse(raw)
  const health = altered.properties.monsters.properties.warden.properties.health
  health['x-sign'] = 'nonnegative'
  await fs.writeFile(path, JSON.stringify(altered))
  const changed = await projects.openSample()
  assert.equal(changed.definition.fields.find(f => f.gameKey === 'warden_health')!.sign, 'nonnegative')
  health['x-sign'] = 'positive'
  health['x-icon'] = { source }
  await fs.writeFile(path, JSON.stringify(altered))
  await assert.rejects(projects.openSample(), /不兼容/)
})

test('头像路径禁止越界、外链、文件链接和目录链接，回退后仍可导出', async t => {
  const { projects, project, home } = await fixture(t)
  const dir = project.directory
  const outside = join(home, 'other.png')
  await fs.writeFile(outside, png)
  await fs.symlink(home, join(dir, 'linked'), 'dir')
  await fs.symlink(outside, join(dir, 'alias.png'))
  await fs.link(outside, join(dir, 'hard.png'))
  await setIcons(dir, {
    slime: { source: 'res://../other.png' }, warden: { source: 'res://linked/other.png' },
    crab: { source: 'res://alias.png' }, mushroom: { source: 'res://hard.png' },
    slime_king: { source: 'https://invalid.example/image.png' },
  })
  const opened = await projects.openSample()
  assert.deepEqual(opened.icons, {})
  await projects.export(opened.session, warden)
  assert.deepEqual(await fs.readFile(outside), png)
})

test('一张图集仅读一次，非法裁剪、伪装 PNG 和超限图片各自回退', async t => {
  const { projects, project } = await fixture(t)
  const dir = project.directory
  const source = 'res://sheet.png'
  const file = join(dir, 'sheet.png')
  await fs.writeFile(file, png)
  await setIcons(dir, {
    slime: { source, region: [0, 0, 2, 2] }, warden: { source, region: [3, 0, 2, 2] },
    crab: { source, region: [0, 0, 0, 1] }, mushroom: { source, region: [0.5, 0, 1, 1] },
    slime_king: { source, region: null },
  })
  const reader = t.mock.method(fs, 'open')
  const opened = await projects.openSample()
  assert.deepEqual(Object.keys(opened.icons!), ['slime'])
  assert.equal(reader.mock.calls.filter(call => call.arguments[0] === file).length, 1)
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(99999, 16)
  for (const value of [oversized, Buffer.from('<svg/>'), Buffer.alloc(1024 * 1024 + 1)]) {
    await fs.writeFile(file, value)
    assert.deepEqual((await projects.openSample()).icons, {})
  }
})

test('跨旧上下限粘贴、草稿、导出和重新打开保持数值，拒绝负数和非正生命值', async t => {
  const { projects, project, file } = await fixture(t)
  const s = new Sheet(project.data, project.definition)
  s.paste('5000\t0\t0.01', [[field('warden_health'), field('warden_damage'), field('warden_cooldown')]])
  s.edit([
    { key: 'warden_speed', value: '321' }, { key: 'hop_distance', value: '1' },
    { key: 'hop_height', value: '0' }, { key: 'king_damage', value: '1234567890.12' },
  ])
  await projects.save(project.session, s.patches)
  const restored = await projects.openSample()
  const result = await projects.export(restored.session, restored.draft)
  const reopened = await projects.openSample()
  assert.deepEqual(reopened.data, result.data)
  assert.deepEqual((reopened.data.monsters as Values).warden, { health: 5000, damage: 0, cooldown: 0.01, speed: 321, walk_rate: 1 })
  assert.equal((reopened.data.monsters as Values).slime_king.damage, 1234567890.12)
  assert.equal((reopened.data.monsters as Values).slime.hop_distance, 1)
  assert.equal((reopened.data.monsters as Values).slime.hop_height, 0)
  for (const invalid of [{ health: 0 }, { damage: -1 }, { cooldown: 0.001 }]) {
    const bad = structuredClone(result.data)
    Object.assign((bad.monsters as Values).warden, invalid)
    await fs.writeFile(file, JSON.stringify(bad))
    await assert.rejects(projects.openSample(), /数值规则/)
  }
})

test('外部表无损读取等值写法，拒绝会被 JSON 静默舍入或归零的数字', async t => {
  const { projects, file } = await fixture(t)
  const original = await fs.readFile(file, 'utf8')
  for (const literal of ['9007199254740993', '1.0000000000000001', '1e-900']) {
    const raw = original.replace('"damage": 10', '"damage": ' + literal)
    await fs.writeFile(file, raw)
    await assert.rejects(projects.openSample(), /damage 无法精确读取/)
    assert.equal(await fs.readFile(file, 'utf8'), raw)
  }
  await fs.writeFile(file, original.replace('"damage": 10', '"damage": 0.1000e2'))
  assert.deepEqual((await projects.openSample()).data, data)
})

test('兼容已创建的旧版独立样例与草稿，升级 schema 后仍可恢复，打开不改文件', async t => {
  const { projects, project, file, home } = await fixture(t)
  const root = project.directory
  const rulesFile = join(root, 'tools/tables/schemas/monsters.schema.json')
  const current = await fs.readFile(rulesFile, 'utf8')
  assert.doesNotMatch(current, /"minimum"|"maximum"/)
  const hash = (value: string) => createHash('sha256').update(value).digest('hex')
  assert.equal(hash(previousRules), '0025f5aed39f7d0fef497b5adee434ecba9c365d611ae7502b010c43ac0f0374')
  const revision = hash(JSON.stringify([
    await fs.readFile(join(root, 'project.godot'), 'utf8'), previousRules, await fs.readFile(file, 'utf8'),
  ]))
  const patches = [{ key: 'warden_speed', value: '321' }]
  await fs.mkdir(join(home, 'drafts'))
  await fs.writeFile(join(home, 'drafts', hash(root) + '.json'), JSON.stringify({ revision, patches }))
  await fs.writeFile(rulesFile, previousRules)
  assert.deepEqual((await projects.openSample()).draft, patches)
  assert.equal(await fs.readFile(rulesFile, 'utf8'), previousRules)
  await fs.writeFile(rulesFile, current)
  const upgraded = await projects.openSample()
  assert.deepEqual(upgraded.draft, patches)
  assert.equal(((await projects.export(upgraded.session, upgraded.draft)).data.monsters as Values).warden.speed, 321)
})
