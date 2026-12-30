import { contextBridge, ipcRenderer } from 'electron'
import type { BalanceApi } from '../shared/project'

const api: BalanceApi = {
  update: (action, proxy) => ipcRenderer.invoke('app:update', action, proxy),
  selectSkillProject: () => ipcRenderer.invoke('skill:select'),
  checkSkill: session => ipcRenderer.invoke('skill:check', session),
  installSkill: session => ipcRenderer.invoke('skill:install', session),
  getAppearance: () => ipcRenderer.invoke('settings:getAppearance'),
  setAppearance: ({ theme, accent }) => ipcRenderer.invoke('settings:setAppearance', theme, accent),
  selectProject: () => ipcRenderer.invoke('project:select'),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  openRecent: directory => ipcRenderer.invoke('project:openRecent', directory),
  forgetProject: directory => ipcRenderer.invoke('project:forget', directory),
  openSample: () => ipcRenderer.invoke('project:sample'),
  reloadProject: session => ipcRenderer.invoke('project:reload', session),
  switchTable: (session, id) => ipcRenderer.invoke('project:table', session, id),
  saveDraft: (session, patches) => ipcRenderer.invoke('project:draft', session, patches),
  exportTables: (session, patches) => ipcRenderer.invoke('project:export', session, patches),
  previewCommit: session => ipcRenderer.invoke('project:previewCommit', session),
  commit: (session, message) => ipcRenderer.invoke('project:commit', session, message),
}
contextBridge.exposeInMainWorld('balance', api)
