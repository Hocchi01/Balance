import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { manageSkill } from '../../scripts/skill.mjs'
import type { Project, ProjectSelection } from '../shared/project'

app.setName('Balance')

function createWindow() {
  const window = new BrowserWindow({
    width: 1120, height: 740, minWidth: 760, minHeight: 480,
    title: 'Balance', backgroundColor: '#14171c', autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'), backgroundThrottling: true,
      nodeIntegration: false, contextIsolation: true, sandbox: true,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

async function selection(load: () => Promise<Project>): Promise<ProjectSelection> {
  try { return { status: 'selected', project: await load() } }
  catch (error) { return { status: 'invalid', message: (error as Error).message } }
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    const owner = BrowserWindow.getAllWindows()[0]
    if (owner?.isMinimized()) owner.restore()
    owner?.focus()
  })
  app.whenReady().then(() => {
    const resources = app.isPackaged ? process.resourcesPath : app.getAppPath()
    let service: Promise<import('./projects').Projects> | undefined
    const projects = () => service ??= import('./projects').then(({ Projects }) =>
      new Projects(app.getPath('userData'), join(resources, 'sample')),
    )
    let chosen: { session: string; directory: string } | undefined
    async function skillRoot(session: string) {
      if (chosen && session === chosen.session) return chosen.directory
      return (await projects()).directory(session)
    }
    let busy = false
    function handle(channel: string, run: (owner: BrowserWindow, session: string, patches: unknown) => Promise<unknown>) {
      ipcMain.handle(channel, async (event, session, patches) => {
        const owner = BrowserWindow.fromWebContents(event.sender)
        if (!owner || event.senderFrame !== owner.webContents.mainFrame) throw Error('请求来源无效')
        if (busy) throw Error('正在处理上一次操作')
        busy = true
        try { return await run(owner, session, patches) }
        finally { busy = false }
      })
    }
    handle('skill:select', async owner => {
      const result = await dialog.showOpenDialog(owner, {
        title: '选择要管理 Skill 的 Godot 项目', properties: ['openDirectory'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      chosen = { directory: result.filePaths[0], session: randomUUID() }
      return { session: chosen.session, status: manageSkill(chosen.directory, resources) }
    })
    handle('skill:check', async (_, session) => manageSkill(await skillRoot(session), resources))
    handle('skill:install', async (_, session) => manageSkill(await skillRoot(session), resources, true))
    handle('project:select', async (owner): Promise<ProjectSelection> => {
      chosen = undefined
      const result = await dialog.showOpenDialog(owner, {
        title: '选择 Godot 项目目录', properties: ['openDirectory'],
      })
      const directory = result.filePaths[0]
      if (result.canceled || !directory) return { status: 'cancelled' }
      return selection(async () => (await projects()).select(directory))
    })
    handle('project:sample', () => {
      chosen = undefined
      return selection(async () => (await projects()).openSample())
    })
    handle('project:reload', (_, session) => selection(async () => (await projects()).reload(session)))
    handle('project:draft', async (_, session, patches) => (await projects()).save(session, patches))
    handle('project:export', async (_, session, patches) => (await projects()).export(session, patches))
    createWindow()
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
