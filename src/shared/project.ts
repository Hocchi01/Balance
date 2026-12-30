import type { Appearance } from './appearance'
import type { UpdateAction, UpdateStatus } from './update'
import type { Definition, GameData, Patch, Sheet } from './table'

export interface ProjectIcon {
  src: string
  region: [number, number, number, number]
}
export type ProjectIcons = Record<string, ProjectIcon>

export interface TableEntry {
  id: string
  title: string
  count: number
  error?: string
  pending?: { revision: string; changes: Sheet['changes']; errors: number }
  notice?: string
}

export interface CommitPreview {
  branch: string
  files: string[]
}

export interface Project {
  tables: TableEntry[]
  definition: Definition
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

export interface SkillStatus {
  dir: string
  version: string
  installed: string | null
  state: 'missing' | 'current' | 'update' | 'newer' | 'blocked'
  message?: string
}

export interface BalanceApi {
  update(action: UpdateAction, proxy?: string): Promise<UpdateStatus>
  selectSkillProject(): Promise<{ session: string; status: SkillStatus } | null>
  checkSkill(session: string): Promise<SkillStatus>
  installSkill(session: string): Promise<SkillStatus>
  getAppearance(): Promise<Appearance>
  setAppearance(settings: Appearance): Promise<void>
  selectProject(): Promise<ProjectSelection>
  recentProjects(): Promise<string[]>
  openRecent(directory: string): Promise<ProjectSelection>
  forgetProject(directory: string): Promise<string[]>
  openSample(): Promise<ProjectSelection>
  reloadProject(session: string): Promise<ProjectSelection>
  switchTable(session: string, id: string): Promise<ProjectSelection>
  saveDraft(session: string, patches: Patch[]): Promise<void>
  exportTables(session: string, patches: Patch[]): Promise<Project>
  previewCommit(session: string): Promise<CommitPreview>
  commit(session: string, message: string): Promise<void>
}
