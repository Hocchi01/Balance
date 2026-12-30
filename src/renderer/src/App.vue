<script setup lang="ts">
import { defineAsyncComponent, ref, shallowRef } from 'vue'
import { FolderOpen, Layers, Play } from '@lucide/vue'
import type { Project } from '../../shared/project'
import SkillManager from './SkillManager.vue'
import GlobalSettings from './GlobalSettings.vue'
import './style.css'

const Workspace = defineAsyncComponent(() => import('./Workspace.vue'))
const project = shallowRef<Project>()
const error = ref('')
const loading = ref(false)

async function open(sample: boolean) {
  error.value = ''
  loading.value = true
  try {
    const result = await (sample ? window.balance.openSample() : window.balance.selectProject())
    if (result.status === 'selected') project.value = result.project
    if (result.status === 'invalid') error.value = result.message
  } catch (err) { error.value = (err as Error).message }
  finally { loading.value = false }
}
</script>

<template>
  <Workspace v-if="project" :initial="project" />
  <main v-else class="welcome">
    <section>
      <div class="brand"><Layers :size="34" /> Balance<span class="spacer"></span><GlobalSettings /></div>
      <h1>Godot 数值表编辑器</h1>
      <p>在本机编辑、校验和导出怪物数值。</p>
      <div class="launch-actions">
        <button class="primary" :disabled="loading" @click="open(false)"><FolderOpen />打开 Godot 项目</button>
        <button :disabled="loading" @click="open(true)"><Play />打开独立样例</button>
      </div>
      <p class="muted">独立样例包含 5 类怪物、33 项数值。首次打开会创建本机副本，之后可继续编辑。</p>
      <SkillManager v-if="!loading" />
      <p v-if="error" role="alert">{{ error }}</p>
    </section>
  </main>
</template>
