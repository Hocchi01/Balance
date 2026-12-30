import type { Appearance } from './appearance'
import type { GameData, Patch } from './table'

export interface Project {
  directory: string
  session: string
  data: GameData
  draft?: Patch[]
  notice?: string
}

export type ProjectSelection =
  | { status: 'selected'; project: Project }
  | { status: 'cancelled' }
  | { status: 'invalid'; message: string }

export interface BalanceApi {
  getAppearance(): Promise<Appearance>
  setAppearance(settings: Appearance): Promise<void>
  selectProject(): Promise<ProjectSelection>
  openSample(): Promise<ProjectSelection>
  reloadProject(session: string): Promise<ProjectSelection>
  saveDraft(session: string, patches: Patch[]): Promise<void>
  exportTable(session: string, patches: Patch[]): Promise<Project>
}
