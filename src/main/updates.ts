import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { UpdateAction, UpdateStatus } from '../shared/update'

const repo = 'Hocchi01/Balance'
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest'

export function proxyAddress(input: unknown): string {
  if (input === '') return ''
  if (typeof input === 'string' && /^https?:\/\/[^\s/?#@;,\\]+\/?$/i.test(input)) {
    try { return new URL(input).origin } catch { /* invalid host or port */ }
  }
  throw Error('请填写有效的 HTTP 或 HTTPS 代理地址，不含账号密码。')
}

export function isNewer(tag: string, current: string) {
  const pattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
  if (!pattern.test(tag) || !pattern.test(current)) throw Error('版本号无效')
  const local = current.split('.').map(Number)
  for (const [i, n] of tag.split('.').map(Number).entries()) {
    if (n !== local[i]) return n > local[i]
  }
  return false
}

interface Release {
  tag_name: string
  body?: string
  draft: boolean
  prerelease: boolean
  assets: { name: string; digest: string; size: number }[]
}

interface Options {
  current: string
  asset: string
  directory: string
  proxy: string
  setProxy: (proxy: string) => Promise<void>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  install: (path: string, version: string) => Promise<void>
}

export class Updates {
  private status: UpdateStatus
  private asset?: Release['assets'][number]
  private get file() { return join(this.options.directory, this.options.asset) }
  constructor(private options: Options) {
    this.status = { current: options.current, stage: 'idle', proxy: options.proxy }
  }

  run(action: UpdateAction, proxy?: string) {
    const { stage } = this.status
    if (action === 'status' || ['checking', 'downloading', 'installing'].includes(stage)) return this.status
    if (action === 'check') {
      this.status = { current: this.options.current, proxy: this.status.proxy, stage: 'checking' }
      void this.check(proxy ?? this.status.proxy).catch(e => this.fail(e))
    } else if (action === 'download' && stage === 'available') {
      this.status.stage = 'downloading'
      void this.download().catch(e => this.fail(e))
    } else if (action === 'install' && stage === 'ready') {
      this.status.stage = 'installing'
      void this.install().catch(e => this.fail(e))
    } else throw Error('当前不能执行该更新操作')
    return this.status
  }

  private fail(error: Error) {
    this.status.stage = 'error'
    this.status.error = error.message || '更新失败，请检查网络或代理后重试。'
  }

  private async check(input: string) {
    const proxy = proxyAddress(input)
    await this.options.setProxy(proxy)
    this.status.proxy = proxy
    const response = await this.options.fetch(latest, {
      signal: AbortSignal.timeout(20000), cache: 'no-store', credentials: 'omit',
    })
    if (!response.ok) throw Error('检查更新失败，GitHub 返回 ' + response.status + '。请检查网络或代理。')
    const release: Release = await response.json()
    if (release.draft || release.prerelease || !release.tag_name?.startsWith('v')) throw Error('无效的正式版信息')
    const version = release.tag_name.slice(1)
    if (!isNewer(version, this.status.current)) {
      this.status.stage = 'current'
      return
    }
    const asset = release.assets.find(item => item.name === this.options.asset)
    if (!asset || !/^sha256:[0-9a-f]{64}$/.test(asset.digest) ||
        !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 512 * 1024 ** 2) {
      throw Error('缺少适用于当前平台的安装包或 SHA-256 校验信息。')
    }
    this.asset = asset
    this.status.version = version
    this.status.notes = typeof release.body === 'string' ? release.body.slice(0, 8000) : ''
    this.status.stage = 'available'
  }

  private async download() {
    const asset = this.asset!
    const url = 'https://github.com/' + repo + '/releases/download/v' + this.status.version + '/' + asset.name
    const response = await this.options.fetch(url, { signal: AbortSignal.timeout(900000), credentials: 'omit' })
    if (!response.ok || !response.body) throw Error('下载更新失败，HTTP ' + response.status)
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 })
    await rm(this.file, { force: true })
    const hash = createHash('sha256')
    let bytes = 0
    const status = this.status
    try {
      await pipeline(response.body, async function* (source) {
        for await (const chunk of source) {
          bytes += chunk.length
          if (bytes > asset.size) throw Error('更新包过大')
          hash.update(chunk)
          status.percent = Math.floor(100 * bytes / asset.size)
          yield chunk
        }
      }, createWriteStream(this.file, { flags: 'wx', mode: 0o600 }))
      if (bytes !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest) throw Error('更新包校验失败')
      status.stage = 'ready'
    } catch (error) {
      await rm(this.file, { force: true })
      throw error
    }
  }

  private async install() {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(this.file)) hash.update(chunk)
    if ('sha256:' + hash.digest('hex') !== this.asset!.digest) throw Error('安装包已改变，请重新下载。')
    await this.options.install(this.file, this.status.version!)
  }
}
