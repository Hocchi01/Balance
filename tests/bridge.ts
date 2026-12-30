import assert from 'node:assert/strict'
import Module from 'node:module'
import { resolve } from 'node:path'
import type { BalanceApi } from '../src/shared/project'

// Exercise the built preload and main handlers. Only native Electron surfaces are replaced.
export async function bridge(home: string, chooseDirectory = () => home) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  let api!: BalanceApi
  const frame = {}
  const event = { senderFrame: frame, sender: {} }
  class WindowStub {
    webContents = { mainFrame: frame, setWindowOpenHandler() {}, on() {} }
    static fromWebContents() { return new WindowStub() }
    loadFile(path: string) { assert.equal(path, resolve('out/renderer/index.html')) }
  }
  const id = require.resolve('electron')
  const original = require.cache[id]
  const stub = new Module(id)
  stub.exports = {
    app: {
      setName() {}, on() {}, requestSingleInstanceLock: () => true, whenReady: async () => {},
      getPath: () => home, getAppPath: () => process.cwd(),
    },
    BrowserWindow: WindowStub,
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
    assert.equal(handlers.size, 8)
    await assert.rejects(handlers.get('project:sample')!({ ...event, senderFrame: {} }), /请求来源无效/)
    return api
  } finally {
    require.cache[id] = original
  }
}
