import { app, BrowserWindow, dialog, session } from 'electron'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Updates, proxyAddress } from './updates'
import { prepareMac } from './install'

export function appUpdates() {
  const mac = process.platform === 'darwin' && process.arch === 'arm64'
  const win = process.platform === 'win32' && process.arch === 'x64'
  const dir = app.getPath('userData')
  const file = join(dir, 'update-proxy.txt')
  let proxy = ''
  try { proxy = proxyAddress(readFileSync(file, 'utf8')) } catch { /* use system proxy */ }

  const network = () => session.fromPartition('balance-updates')
  const updates = new Updates({
    current: app.getVersion(), directory: join(dir, 'updates'), proxy,
    asset: mac ? 'Balance-darwin-arm64.zip' : win ? 'Balance-windows-x64.exe' : '',
    async setProxy(address) {
      const client = network()
      await client.closeAllConnections()
      await client.setProxy(address ? { mode: 'fixed_servers', proxyRules: address } : { mode: 'system' })
      if (address !== proxy) {
        await writeFile(file, address, { mode: 0o600 })
        proxy = address
      }
    },
    fetch: (url, init) => network().fetch(url, init),
    async install(path, version) {
      if (!app.isPackaged || !(mac || win)) throw Error('请在正式版中安装更新。')
      const prepared = mac ? await prepareMac(resolve(process.execPath, '../../..'), path, version) : null
      const owner = BrowserWindow.getAllWindows()[0]
      if (!owner) {
        await prepared?.clean()
        throw Error('窗口已关闭，请重新检查更新。')
      }
      return new Promise<void>((_, reject) => {
        function cancel() {
          app.off('will-quit', install)
          void prepared?.clean().catch(() => {})
          reject(Error('已取消安装，请保存草稿后重试。'))
        }
        function install() {
          try {
            if (prepared) {
              prepared.replace()
              app.relaunch()
              prepared.removeBackup()
            } else {
              const child = spawn(path, ['/S', '--force-run'], { detached: true, stdio: 'ignore' })
              child.on('error', err => dialog.showErrorBox('安装失败', err.message))
              child.unref()
            }
          } catch (error) {
            dialog.showErrorBox('安装更新失败', (error as Error).message)
          }
        }
        owner.webContents.once('will-prevent-unload', cancel)
        app.once('will-quit', install)
        app.quit()
      })
    },
  })
  if (app.isPackaged && (mac || win)) updates.run('check')
  return updates
}
