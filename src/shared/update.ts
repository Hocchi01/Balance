export interface UpdateStatus {
  current: string
  proxy: string
  stage: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'
  version?: string
  notes?: string
  percent?: number
  error?: string
}

export type UpdateAction = 'status' | 'check' | 'download' | 'install'
