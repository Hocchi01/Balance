import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isNewer, proxyAddress, Updates } from '../src/main/updates'

test('比较正式版本，拒绝预发布和不安全代理', () => {
  assert.ok(isNewer('0.10.0', '0.9.9'))
  assert.ok(!isNewer('0.1.0', '0.1.0'))
  assert.ok(!isNewer('0.1.9', '1.0.0'))
  assert.throws(() => isNewer('1.0.0-beta', '0.1.0'))
  assert.equal(proxyAddress('http://127.0.0.1:7890'), 'http://127.0.0.1:7890')
  for (const raw of ['http://a:b@server', 'file:///a', 'http://host/path', 'http://host;direct://']) {
    assert.throws(() => proxyAddress(raw))
  }
})

test('更新仅接受本平台正式包，下载和安装前分别校验', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'balance-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const asset = 'Balance-darwin-arm64.zip'
  const digest = 'sha256:' + createHash('sha256').update('zip').digest('hex')
  let data = 'bad'
  let installed = ''
  const release = { tag_name: 'v0.1.1', assets: [{ name: 'other', size: 3, digest }] }
  const updates = new Updates({
    directory, current: '0.1.0', asset, proxy: '',
    async setProxy() {},
    async fetch(url) {
      if (url === 'https://api.github.com/repos/Hocchi01/Balance/releases/latest') return Response.json(release)
      assert.equal(url, 'https://github.com/Hocchi01/Balance/releases/download/v0.1.1/' + asset)
      return new Response(data)
    },
    async install(_, version) { installed = version },
  })
  async function expectStage(stage: string) {
    for (let i = 0; i < 100 && updates.run('status').stage !== stage; i++) await delay(10)
    const state = updates.run('status')
    assert.equal(state.stage, stage, JSON.stringify(state))
  }
  assert.throws(() => updates.run('install'))
  updates.run('check')
  await expectStage('error')
  release.assets[0].name = asset
  for (const mode of ['corrupt', 'modified', 'valid']) {
    updates.run('check')
    await expectStage('available')
    updates.run('download')
    updates.run('check')
    if (mode === 'corrupt') {
      await expectStage('error')
      data = 'zip'
      continue
    }
    await expectStage('ready')
    assert.equal(updates.run('status').percent, 100)
    if (mode === 'modified') await writeFile(join(directory, asset), 'bad')
    updates.run('install')
    if (mode === 'modified') {
      await expectStage('error')
      assert.equal(installed, '')
    }
  }
  for (let i = 0; i < 100 && !installed; i++) await delay(10)
  assert.equal(installed, '0.1.1')
})
