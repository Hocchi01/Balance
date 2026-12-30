import assert from 'node:assert/strict'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { BalanceApi } from '../src/shared/project'
import type { Appearance } from '../src/shared/appearance'

// Exercise the built preload and main handlers. Only native Electron surfaces are replaced.
export async function bridge(home: string, chooseDirectory = () => home) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  let api!: BalanceApi
  const frame = {}
  const event = { senderFrame: frame, sender: {} }
  const nativeTheme = {
    themeSource: 'light' as Appearance['theme'],
    get shouldUseDarkColors() { return this.themeSource === 'dark' },
  }
  class WindowStub {
    webContents = { mainFrame: frame, setWindowOpenHandler() {}, on() {} }
    static fromWebContents() { return new WindowStub() }
    isDestroyed() { return false }
    setBackgroundColor() {}
    loadFile(path: string) { assert.equal(path, resolve('out/renderer/index.html')) }
  }
  const id = require.resolve('electron')
  const original = require.cache[id]
  const stub = new Module(id)
  stub.exports = {
    session: { fromPartition: () => ({
      async closeAllConnections() {},
      async setProxy() {},
      async fetch(url: string) {
        if (!url.endsWith('/latest')) return new Response('zip')
        const digest = 'sha256:' + createHash('sha256').update('zip').digest('hex')
        return Response.json({
          tag_name: 'v0.1.1', body: '测试更新内容',
          assets: ['Balance-darwin-arm64.zip', 'Balance-windows-x64.exe', ''].map(name => ({ name, size: 3, digest })),
        })
      },
    }) },
    app: {
      setName() {}, on() {}, requestSingleInstanceLock: () => true, whenReady: async () => {},
      getPath: () => home, getAppPath: () => process.cwd(), getVersion: () => '0.1.0',
    },
    BrowserWindow: WindowStub,
    nativeTheme,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [chooseDirectory()] }) },
    ipcMain: { handle: handlers.set.bind(handlers) },
    ipcRenderer: {
      invoke: async (channel: string, ...args: unknown[]) =>
        structuredClone(await handlers.get(channel)!(event, ...structuredClone(args))),
    },
    contextBridge: {
      exposeInMainWorld(name: string, exposed: BalanceApi) {
        assert.equal(name, 'balance')
        api = exposed
      },
    },
  }
  require.cache[id] = stub
  try {
    require(resolve('out/main/index.js'))
    require(resolve('out/preload/index.js'))
    await Promise.resolve()
    assert.equal(handlers.size, 15)
    await assert.rejects(handlers.get('app:update')!({ ...event, senderFrame: {} }, 'install'), /请求来源无效/)
    await assert.rejects(handlers.get('project:sample')!({ ...event, senderFrame: {} }), /请求来源无效/)
    await assert.rejects(handlers.get('settings:setAppearance')!(event, 'invalid', 'mint'), /无效的主题/)
    await assert.rejects(handlers.get('settings:setAppearance')!(event, 'light', 'toString'), /无效的主题色/)
    return { api, nativeTheme }
  } finally {
    require.cache[id] = original
  }
}
