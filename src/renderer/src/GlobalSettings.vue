<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger } from 'reka-ui'
import { Check, Download, Moon, RefreshCw, Settings, Sun, X } from '@lucide/vue'
import type { UpdateAction, UpdateStatus } from '../../shared/update'
import { accents, type Appearance } from '../../shared/appearance'
import { appearance, applyAppearance } from './appearance'

const open = defineModel<boolean>('open', { default: false })
defineProps<{ dirty?: boolean }>()
const status = ref<UpdateStatus>()
const proxy = ref('')
const pending = computed(() => ['checking', 'downloading', 'installing'].includes(status.value?.stage ?? ''))
let timer: number | undefined
let disposed = false
async function update(action: UpdateAction) {
  clearTimeout(timer)
  try {
    const result = await window.balance.update(action, action === 'check' ? proxy.value.trim() : undefined)
    if (!status.value) proxy.value = result.proxy
    status.value = result
    if (!disposed && pending.value) timer = window.setTimeout(() => update('status'), 350)
  } catch (err) {
    error.value = (err as Error).message
  }
}
onMounted(() => update('status'))
onUnmounted(() => { disposed = true; clearTimeout(timer) })
const themes = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
] as const
const saving = ref(false)
const error = ref('')

async function select(change: Partial<Appearance>) {
  const current = appearance.value
  const next = { ...current, ...change }
  if (saving.value || (next.theme === current.theme && next.accent === current.accent)) return
  saving.value = true
  error.value = ''
  try {
    await window.balance.setAppearance(next)
    applyAppearance(next)
  } catch {
    error.value = '无法保存主题，请检查本机存储权限后重试。'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger class="settings-trigger" aria-label="全局设置"><Settings />全局设置
      <small v-if="status?.version" class="accent">新版本</small>
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="shade" />
      <DialogContent class="dialog settings">
        <DialogTitle>全局设置</DialogTitle>
        <DialogClose aria-label="关闭全局设置" class="settings-close"><X /></DialogClose>
        <fieldset>
          <legend>界面主题</legend>
          <div class="theme-options">
            <button v-for="item in themes" :key="item.value" :aria-pressed="appearance.theme === item.value"
              :aria-disabled="saving" @click="select({ theme: item.value })">
              <span class="theme-preview" :style="{ colorScheme: item.value }" aria-hidden="true">
                <span></span><span></span><span></span>
              </span>
              <component :is="item.icon" />{{ item.label }}
              <Check v-if="appearance.theme === item.value" class="accent" />
            </button>
          </div>
        </fieldset>
        <fieldset>
          <legend>主题色</legend>
          <div class="accent-options">
            <button v-for="(name, key) in accents" :key="key" :data-accent="key"
              :aria-pressed="appearance.accent === key" :aria-disabled="saving" @click="select({ accent: key })">
              <span><Check v-if="appearance.accent === key" /></span>{{ name }}
            </button>
          </div>
        </fieldset>
        <DialogDescription>外观设置自动保存在本机，对所有项目生效。</DialogDescription>
        <section v-if="status" class="software-update">
          <div class="version-row">
            <strong>软件更新</strong><span class="muted">v{{ status.current }}</span>
            <span class="spacer"></span>
            <button :disabled="pending" @click="update('check')"><RefreshCw />
              {{ status.stage === 'checking' ? '正在检查' : '检查更新' }}
            </button>
          </div>
          <label>代理<input v-model="proxy" :disabled="pending" placeholder="留空使用系统代理" maxlength="256"
            @keydown.enter.prevent="update('check')"></label>
          <p v-if="status.stage === 'error'" role="alert">{{ status.error }}</p>
          <p v-else-if="status.stage === 'current'" role="status" class="muted">已是最新版本</p>
          <template v-else-if="status.version">
            <div class="version-row" role="status">
              <strong class="accent">新版本 v{{ status.version }}</strong><span class="spacer"></span>
              <button v-if="status.stage === 'available'" class="primary" @click="update('download')"><Download />下载更新</button>
              <template v-if="status.stage === 'downloading'">
                <progress :value="status.percent" max="100" aria-label="下载进度"></progress>{{ status.percent ?? 0 }}%
              </template>
              <button v-if="status.stage === 'ready'" class="primary" :disabled="dirty || saving"
                @click="update('install')"><RefreshCw />重启安装</button>
              <span v-if="status.stage === 'installing'">正在准备安装…</span>
            </div>
            <p v-if="status.stage === 'ready' && dirty" role="alert">请先保存草稿，再重启安装。</p>
            <p v-if="status.notes" class="release-notes">{{ status.notes }}</p>
          </template>
        </section>
        <p v-if="error" role="alert">{{ error }}</p>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
