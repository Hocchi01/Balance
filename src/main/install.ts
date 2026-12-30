import { execFile } from 'node:child_process'
import { renameSync, rmSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export async function prepareMac(bundle: string, archive: string, version: string) {
  const temp = await mkdtemp(join(dirname(bundle), '.balance-'))
  const next = join(temp, 'Balance.app')
  const backup = join(temp, 'previous.app')
  const clean = () => rm(temp, { recursive: true, force: true })
  try {
    await run('/usr/bin/ditto', ['-x', '-k', archive, temp])
    if ((await readdir(temp)).join() !== 'Balance.app') throw Error('更新包目录不正确')
    const plist = join(next, 'Contents/Info.plist')
    const read = async (key: string) =>
      (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()
    if (await read('CFBundleShortVersionString') !== version ||
        await read('CFBundleIdentifier') !== 'com.hocchi01.balance') throw Error('更新包版本或应用标识不匹配')
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
  } catch (error) {
    await clean()
    throw error
  }
  return {
    clean,
    removeBackup() { rmSync(temp, { recursive: true, force: true }) },
    replace() {
      renameSync(bundle, backup)
      try { renameSync(next, bundle) }
      catch (error) {
        renameSync(backup, bundle)
        throw error
      }
    },
  }
}
