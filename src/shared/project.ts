import type { GameData, Patch } from './table'

export interface ProjectIcon {
  src: string
  region: [number, number, number, number]
}
export type ProjectIcons = Record<string, ProjectIcon>

export interface Project {
  icons?: ProjectIcons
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
  selectProject(): Promise<ProjectSelection>
  openSample(): Promise<ProjectSelection>
  reloadProject(session: string): Promise<ProjectSelection>
  saveDraft(session: string, patches: Patch[]): Promise<void>
  exportTable(session: string, patches: Patch[]): Promise<Project>
}
