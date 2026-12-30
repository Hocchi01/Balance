<script setup lang="ts">
import { defineAsyncComponent, ref, shallowRef } from 'vue'
import { FolderOpen, Layers, Play, X } from '@lucide/vue'
import type { Project } from '../../shared/project'
import SkillManager from './SkillManager.vue'
import GlobalSettings from './GlobalSettings.vue'
import './style.css'

const Workspace = defineAsyncComponent(() => import('./Workspace.vue'))
const project = shallowRef<Project>()
const error = ref('')
const loading = ref(false)
const recent = ref<string[]>([])

async function open(sample: boolean, directory?: string) {
  error.value = ''
  loading.value = true
  try {
    const api = window.balance
    const result = await (directory ? api.openRecent(directory) : sample ? api.openSample() : api.selectProject())
    if (result.status === 'selected') project.value = result.project
    if (result.status === 'invalid') error.value = directory ? `无法打开 ${directory}。\n${result.message}` : result.message
  } catch (err) { error.value = (err as Error).message }
  finally { loading.value = false }
}

async function home(restore: boolean) {
  project.value = undefined
  loading.value = true
  error.value = ''
  try {
    recent.value = await window.balance.recentProjects()
    if (restore && recent.value.length) await open(false, recent.value[0])
  } catch { error.value = '无法读取最近项目记录，请手动打开项目。' }
  finally { loading.value = false }
}

async function forget(path: string) {
  loading.value = true
  error.value = ''
  try { recent.value = await window.balance.forgetProject(path) }
  catch { error.value = '无法移除最近项目记录。' }
  finally { loading.value = false }
}

void home(true)
</script>

<template>
  <Workspace v-if="project" :initial="project" @home="home(false)" />
  <main v-else class="welcome">
    <section :inert="loading || undefined">
      <div class="brand"><Layers :size="34" /> Balance<span class="spacer"></span><GlobalSettings /></div>
      <h1>Godot 数值表编辑器</h1>
      <p>在本机编辑、校验和导出游戏数值表。</p>
      <div class="launch-actions">
        <button class="primary" :disabled="loading" @click="open(false)"><FolderOpen />打开 Godot 项目</button>
        <button :disabled="loading" @click="open(true)"><Play />打开独立样例</button>
      </div>
      <p class="muted">独立样例包含 5 类怪物、33 项数值。首次打开会创建本机副本，之后可继续编辑。</p>
      <SkillManager v-if="!loading" />
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="recent.length">
        <h2 class="recent-heading">最近项目</h2>
        <div class="recent-list">
          <div v-for="path in recent" :key="path">
            <button class="recent-open" :title="path" @click="open(false, path)">
              <FolderOpen /><span><strong>{{ path.split(/[\\/]/).pop() }}</strong><small>{{ path }}</small></span>
            </button>
            <button :aria-label="'从最近项目移除 ' + path" title="从最近项目移除" @click="forget(path)"><X /></button>
          </div>
        </div>
      </template>
    </section>
  </main>
</template>
