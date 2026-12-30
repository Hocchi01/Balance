<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { CheckCircle2, Download, Package, RefreshCw, X } from '@lucide/vue'
import type { SkillStatus } from '../../shared/project'

const props = defineProps<{ session?: string }>()
const open = ref(false)
const target = ref('')
const status = ref<SkillStatus>()
const pending = ref(false)
const error = ref('')
const success = ref('')
const labels = { missing: '未安装', update: '可更新', current: '已是最新', newer: '项目较新', blocked: '需处理' }
const label = computed(() => pending.value ? '检查中' : error.value ? '检查失败'
  : status.value ? labels[status.value.state] : '')
const action = computed(() => status.value?.state === 'missing' ? '安装 Skill'
  : status.value?.state === 'update' ? '更新 Skill' : '')

async function run(operation: 'choose' | 'check' | 'apply') {
  pending.value = true
  error.value = success.value = ''
  try {
    const api = window.balance
    if (operation === 'choose') {
      const choice = await api.selectSkillProject()
      if (!choice) return
      target.value = choice.session
      status.value = choice.status
      open.value = true
    } else if (operation === 'check') {
      status.value = await api.checkSkill(target.value)
    } else {
      const updating = status.value?.state === 'update'
      status.value = await api.installSkill(target.value)
      if (status.value.state === 'current') success.value = updating ? '更新完成' : '安装完成'
    }
  } catch (err) {
    error.value = (err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    status.value = undefined
    if (operation === 'choose') open.value = true
  } finally { pending.value = false }
}

watch(() => props.session, session => {
  if (!session) return
  target.value = session
  status.value = undefined
  void run('check')
}, { immediate: true })

function show() {
  if (!props.session) return run('choose')
  open.value = true
  return run('check')
}
</script>

<template>
  <button class="skill-launch" :disabled="pending" @click="show">
    <Package />
    <template v-if="session">
      Skill
      <small :class="{ accent: status?.state === 'current', available: status?.state === 'update', red: error || status?.message }">{{ label }}</small>
    </template>
    <template v-else>安装或更新项目 Skill</template>
  </button>
  <DialogRoot :open="open" @update:open="!pending && (open = $event)">
    <DialogPortal>
      <DialogOverlay class="shade" />
      <DialogContent class="dialog skill-dialog" @keydown.stop>
        <DialogTitle><Package :size="19" />balance-config</DialogTitle>
        <DialogDescription>{{ status?.dir || '项目 Skill' }}</DialogDescription>
        <dl v-if="status">
          <div><dt>项目版本</dt><dd>{{ status.installed || (status.state === 'missing' ? '未安装' : '未知') }}</dd></div>
          <div><dt>Balance 内置版本</dt><dd>{{ status.version }}</dd></div>
        </dl>
        <p v-if="error || status?.message" role="alert">{{ error || status?.message }}</p>
        <div v-else role="status" :class="{ accent: status?.state === 'current', available: status?.state === 'update' }">
          <CheckCircle2 v-if="status?.state === 'current'" :size="16" />
          {{ success || (status?.state === 'newer' ? '项目版本更高，无需更新' : label) }}
        </div>
        <div class="actions">
          <button v-if="target" :disabled="pending" @click="run('check')"><RefreshCw />重新检查</button>
          <span class="spacer"></span>
          <button :disabled="pending" @click="open = false"><X />关闭</button>
          <button v-if="action" class="primary" :disabled="pending" @click="run('apply')"><Download />{{ action }}</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.skill-launch small { margin-left: auto }
.available { color: light-dark(#91540b, #ecc386) }
.skill-dialog { width: min(90vw, 490px); max-height: 90vh; overflow: auto }
h2, [role=status] { display: flex; align-items: center; gap: 8px }
h2 svg { color: var(--accent) }
dl { display: grid; grid-template-columns: 1fr 1fr; padding-block: 14px; border-block: 1px solid var(--line); gap: 12px }
dt { font-size: 12px; color: var(--dim) }
dd { margin: 4px 0 0; font-size: 16px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere }
p[role=alert] { color: var(--red); margin-top: 12px }
</style>
