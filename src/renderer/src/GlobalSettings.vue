<script setup lang="ts">
import { ref } from 'vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger } from 'reka-ui'
import { Check, Moon, Settings, Sun, X } from '@lucide/vue'
import { accents, type Appearance } from '../../shared/appearance'
import { appearance, applyAppearance } from './appearance'

const open = defineModel<boolean>('open', { default: false })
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
    <DialogTrigger class="settings-trigger"><Settings />全局设置</DialogTrigger>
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
        <p v-if="error" role="alert">{{ error }}</p>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
