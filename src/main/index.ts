import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { manageSkill } from '../../scripts/skill.mjs'
import { defaultAppearance, isAccent, type Appearance } from '../shared/appearance'
import type { Project, ProjectSelection } from '../shared/project'
import { appUpdates } from './appUpdates'
import type { UpdateAction } from '../shared/update'

app.setName('Balance')

function loadAppearance(file: string): Appearance {
  try {
    const { theme, accent } = JSON.parse(readFileSync(file, 'utf8'))
    return {
      theme: theme === 'light' ? 'light' : defaultAppearance.theme,
      accent: isAccent(accent) ? accent : defaultAppearance.accent,
    }
  } catch {
    return defaultAppearance
  }
}

const backgrounds = { dark: '#14171c', light: '#f3f6fa' }

function createWindow() {
  const window = new BrowserWindow({
    width: 1120, height: 740, minWidth: 760, minHeight: 480,
    title: 'Balance', autoHideMenuBar: true,
    icon: join(app.getAppPath(), 'resources/icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? backgrounds.dark : backgrounds.light,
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
    if (!app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'resources/icon.png'))
    const settingsFile = join(app.getPath('userData'), 'settings.json')
    let appearance = loadAppearance(settingsFile)
    nativeTheme.themeSource = appearance.theme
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
    const updates = appUpdates()
    ipcMain.handle('app:update', async (event, action: UpdateAction, proxy?: string) => {
      const owner = BrowserWindow.fromWebContents(event.sender)
      if (!owner || event.senderFrame !== owner.webContents.mainFrame) throw Error('请求来源无效')
      if (busy && action === 'install') throw Error('请等待当前操作完成。')
      return updates.run(action, proxy)
    })
    function handle(channel: string, run: (owner: BrowserWindow, argument: string, payload: unknown) => Promise<unknown>) {
      ipcMain.handle(channel, async (event, argument, payload) => {
        const owner = BrowserWindow.fromWebContents(event.sender)
        if (!owner || event.senderFrame !== owner.webContents.mainFrame) throw Error('请求来源无效')
        if (busy || updates.run('status').stage === 'installing') throw Error('正在处理上一次操作')
        busy = true
        try { return await run(owner, argument, payload) }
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
    handle('settings:getAppearance', async () => appearance)
    handle('settings:setAppearance', async (owner, theme, accent) => {
      if (theme !== 'light' && theme !== 'dark') throw Error('无效的主题')
      if (!isAccent(accent)) throw Error('无效的主题色')
      const next = { theme, accent } satisfies Appearance
      const temp = settingsFile + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
        await rename(temp, settingsFile)
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
      if (appearance.theme !== theme) {
        nativeTheme.themeSource = theme
        if (!owner.isDestroyed()) owner.setBackgroundColor(backgrounds[theme])
      }
      appearance = next
    })
    handle('project:recent', async () => (await projects()).recent())
    handle('project:forget', async (_, directory) => (await projects()).forget(directory))
    handle('project:openRecent', (_, directory) => {
      chosen = undefined
      return selection(async () => (await projects()).openRecent(directory))
    })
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
    handle('project:table', (_, session, id) => selection(async () => {
      if (typeof id !== 'string') throw Error('无效表名')
      return (await projects()).switchTable(session, id)
    }))
    handle('project:draft', async (_, session, patches) => (await projects()).save(session, patches))
    handle('project:export', async (_, session, patches) => (await projects()).export(session, patches))
    handle('project:previewCommit', async (_, session) => (await projects()).previewCommit(session))
    handle('project:commit', async (_, session, message) => (await projects()).commit(session, message))
    createWindow()
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
