import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Projects } from '../src/main/projects'
import { Sheet, fields, groups, columnsFor, rows, issue, type GameData } from '../src/shared/table'
import data from '../sample/data/monsters.json'
import { fixture } from './fixture'

const sheet = () => new Sheet(data as GameData)
const field = (key: string) => fields.find(f => f.key === key)!
const warden = [
  { key: 'warden_health', value: '80' },
  { key: 'warden_damage', value: '25' },
  { key: 'warden_speed', value: '95' },
]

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

test('每个字段的边界和格式，浮点输入不做隐式取整', () => {
  for (const f of fields) {
    assert.equal(issue(f, String(f.min)), '')
    assert.equal(issue(f, String(f.max)), '')
    for (const invalid of ['', ' ', '2.345', '1e1', 'NaN', '-1', '.8', '1.', String(f.max + 1)]) {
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

test('倍率按精度四舍五入，一次撤销，越界禁止导出', () => {
  const s = sheet()
  const selection = [field('warden_damage'), field('hop_distance'), field('hop_air')]
  s.multiply(selection, '1.1')
  assert.deepEqual(selection.map(f => s.value(f)), ['22', '70', '0.26'])
  s.undo()
  assert.equal(s.changes.length, 0)
  assert.throws(() => s.multiply(selection, '0'))
  s.multiply(selection, '10')
  assert.throws(() => s.serialize())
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

test('类型、必填、整数、精度、范围、非法关联都可存草稿，主进程拒绝导出', async t => {
  const { projects, project, file } = await fixture(t)
  const original = await fs.readFile(file)
  let session = project.session
  for (const [key, value] of [
    ['mushroom_hold', '251'], ['mushroom_range', '143'], ['warden_damage', '文字'],
    ['warden_damage', ''], ['hop_height', '10.0'], ['slime_cooldown', '0.099'], ['king_damage', '101'],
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
  assert.equal(valid.data.monsters.slime.hop_air, 0.29)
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
