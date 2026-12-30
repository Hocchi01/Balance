<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue'
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import {
  ArrowRight, Check, CheckCircle2, CircleAlert, Download, FolderOpen, History, Info, Layers, ListFilter,
  Redo2, RefreshCw, RotateCcw, Save, Table2, Undo2, X, ChevronsUpDown, FileJson, Play,
} from '@lucide/vue'
import { Sheet, fields, groups, constraint, type Field, type Group } from '../../shared/table'
import type { Project } from '../../shared/project'
import Grid from './Grid.vue'
import SkillManager from './SkillManager.vue'
import GlobalSettings from './GlobalSettings.vue'

const props = defineProps<{ initial: Project }>()
const emit = defineEmits<{ home: [] }>()
const grid = ref<InstanceType<typeof Grid>>()
const project = shallowRef(props.initial)
const sheet = shallowRef(new Sheet(props.initial.data))
const saved = ref('')
const group = ref<Group>('基础属性')
const active = shallowRef<Field>()
const selected = shallowRef<Field[]>([])
const count = ref(0)
const panel = ref('字段说明')
const busy = ref(false)
const settingsOpen = ref(false)
const note = ref('')
const failure = ref('')
const factor = ref('1.1')
const modal = ref<'' | 'export' | 'switch' | 'reload' | 'close' | 'sample' | 'home'>('')
const name = computed(() => project.value.directory.split(/[\\/]/).pop())
const changes = computed(() => sheet.value.changes)
const errors = computed(() => sheet.value.errors)
const invalid = computed(() => fields.filter(f => errors.value.has(f.key)))
const dirty = computed(() => saved.value !== JSON.stringify(sheet.value.patches))
const restorable = computed(() => selected.value.some(f => sheet.value.changed(f)))
const panels = computed(() => [
  { label: '字段说明', icon: Info }, { label: '修改记录', icon: ListFilter, count: changes.value.length },
  { label: '错误定位', icon: CircleAlert, count: invalid.value.length },
])

function load(next: Project, message = '') {
  project.value = next
  const model = new Sheet(next.data)
  if (next.draft?.length) model.edit(next.draft)
  sheet.value = model
  saved.value = JSON.stringify(model.patches)
  note.value = next.notice || message || (next.draft?.length ? '已恢复本机草稿' : '')
  failure.value = ''
  panel.value = model.errors.size ? '错误定位' : '字段说明'
}
load(props.initial)

function select(cells: Field[], field: Field | undefined, size: number) {
  selected.value = cells
  active.value = field
  count.value = size
}
function fail(message: string) {
  failure.value = message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}
function edited() {
  triggerRef(sheet)
  note.value = failure.value = ''
  if (errors.value.size) panel.value = '错误定位'
  else if (panel.value === '错误定位') panel.value = '字段说明'
}
function run(action: () => void) {
  if (busy.value || modal.value) return
  try {
    action()
    edited()
    grid.value?.focus()
  } catch (err) { fail((err as Error).message) }
}
function navigate(f: Field) {
  group.value = f.group
  nextTick(() => grid.value?.locate(f))
}
async function io(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  try { await action() }
  catch (err) { fail((err as Error).message) }
  finally { busy.value = false }
}
function save() {
  if (!dirty.value) return
  return io(async () => {
    const patches = sheet.value.patches
    await window.balance.saveDraft(project.value.session, patches)
    saved.value = JSON.stringify(patches)
    note.value = '草稿已保存，源文件未改动'
  })
}

function request(action: typeof modal.value) {
  if (busy.value) return
  modal.value = action
  if (action !== 'export' && !dirty.value) void confirm()
}
let allowClose = false
function closeGuard(event: BeforeUnloadEvent) {
  if (allowClose) return
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  if (busy.value || dirty.value) {
    event.preventDefault()
    event.returnValue = false
    if (!busy.value) {
      settingsOpen.value = false
      modal.value = 'close'
    }
  }
}
function confirm() {
  const action = modal.value
  modal.value = ''
  if (action === 'home') return emit('home')
  if (action === 'close') {
    allowClose = true
    window.close()
    return
  }
  return io(async () => {
    const api = window.balance
    const session = project.value.session
    if (action === 'export') {
      load({ ...await api.exportTable(session, sheet.value.patches), icons: project.value.icons }, '已导出并回读核对')
    } else {
      const result = await (action === 'reload' ? api.reloadProject(session)
        : action === 'sample' ? api.openSample() : api.selectProject())
      if (result.status === 'invalid') fail(result.message)
      if (result.status === 'selected') {
        load(result.project)
        group.value = '基础属性'
        await nextTick()
        grid.value?.locate()
      }
    }
  })
}
function shortcut(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || modal.value || settingsOpen.value || busy.value) return
  const key = e.key.toLowerCase()
  if (key === 's') {
    e.preventDefault()
    if (e.target instanceof HTMLInputElement) e.target.blur()
    void save()
  } else if (!(e.target instanceof HTMLInputElement) && (key === 'z' || key === 'y')) {
    e.preventDefault()
    run(() => e.shiftKey || key === 'y' ? sheet.value.redo() : sheet.value.undo())
  }
}
onMounted(() => {
  window.addEventListener('keydown', shortcut)
  window.addEventListener('beforeunload', closeGuard)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut)
  window.removeEventListener('beforeunload', closeGuard)
})
</script>

<template>
  <main class="workspace" :inert="busy || undefined">
    <header>
      <div class="brand"><Layers :size="23" />Balance</div>
      <span class="path" :title="project.directory">{{ name }}</span>
      <span class="slash">/</span><strong>怪物数值</strong>
      <span class="spacer"></span>
      <span class="save-state" :class="{ dirty }">{{ dirty ? '草稿未保存' : changes.length ? '草稿已保存' : '与源文件一致' }}</span>
      <button :disabled="!dirty" title="⌘ / Ctrl + S" @click="save"><Save />保存草稿</button>
      <button class="primary" :disabled="!changes.length || !!errors.size" :title="errors.size ? '请先修复错误' : '预览差异后导出'" @click="request('export')"><Download />导出</button>
    </header>
    <aside>
      <div class="caption">表目录</div>
      <div class="current"><Table2 />怪物数值<span class="spacer"></span><span>5</span></div>
      <div class="file"><FileJson />monsters.json</div>
      <div class="spacer"></div>
      <div class="caption">项目</div>
      <SkillManager :key="project.session" :session="project.session" />
      <button @click="request('reload')" title="重新读取文件和本机草稿"><RefreshCw />重新载入</button>
      <button @click="request('sample')"><Play />独立样例</button>
      <button @click="request('home')"><History />最近项目</button>
      <button @click="request('switch')"><FolderOpen />切换项目</button>
      <GlobalSettings v-model:open="settingsOpen" :dirty="dirty || busy" />
    </aside>
    <section class="desk">
      <TabsRoot v-model="group" class="views">
        <TabsList aria-label="属性视图">
          <TabsTrigger v-for="g in groups" :key="g" :value="g">{{ g }}<i v-if="invalid.some(f => f.group === g)"></i></TabsTrigger>
        </TabsList>
      </TabsRoot>
      <div class="tools">
        <button title="撤销 (⌘ / Ctrl + Z)" aria-label="撤销" :disabled="!sheet.canUndo" @click="run(() => sheet.undo())"><Undo2 /></button>
        <button title="重做 (⌘ / Ctrl + Shift + Z)" aria-label="重做" :disabled="!sheet.canRedo" @click="run(() => sheet.redo())"><Redo2 /></button>
        <span class="divider"></span>
        <button :disabled="!restorable" @click="run(() => sheet.restore(selected))"><RotateCcw />恢复原值</button>
        <span class="divider"></span>
        <form @submit.prevent="run(() => sheet.multiply(selected, factor))">
          <label>× <input v-model="factor" inputmode="decimal" aria-label="倍率" maxlength="12"></label>
          <button :disabled="!selected.length" title="应用到选区内可编辑数值，按字段精度四舍五入">应用倍率</button>
        </form>
        <span class="spacer"></span><span class="muted counter">已选 {{ count }} 格 · 可编辑 {{ selected.length }}</span>
      </div>
      <Grid ref="grid" :icons="project.icons" :group="group" :sheet="sheet" :errors="errors" @select="select" @edited="edited" @message="fail" />
      <div class="hints"><ChevronsUpDown />方向键移动　Shift 扩选　双击或 Enter 编辑　⌘ / Ctrl + C、V 复制粘贴</div>
      <div v-if="failure || note" class="notice" :role="failure ? 'alert' : 'status'">
        <CircleAlert v-if="failure" /><Check v-else />{{ failure || note }}
        <button aria-label="关闭消息" @click="failure = note = ''"><X /></button>
      </div>
      <TabsRoot v-model="panel" class="inspector">
        <TabsList aria-label="检查器">
          <TabsTrigger v-for="item in panels" :key="item.label" :value="item.label">
            <component :is="item.icon" />{{ item.label }}
            <b v-if="item.count != null" :class="{ red: item.label === '错误定位' && item.count }">{{ item.count }}</b>
          </TabsTrigger>
        </TabsList>
        <div class="details">
          <template v-if="panel === '字段说明'">
            <div v-if="active" class="info">
              <div><strong>{{ active.monster }} · {{ active.label }}</strong><code>{{ active.key }}</code></div>
              <div><small>取值规则 · 必填</small>{{ constraint(active) }}</div>
              <div><small>源文件</small>{{ sheet.original(active) }}</div>
              <div><small>当前值</small><strong class="accent">{{ sheet.value(active) || '空值' }}</strong></div>
            </div>
            <p v-else>—　此怪物不使用该属性，只读。</p>
          </template>
          <template v-else-if="panel === '修改记录'">
            <p v-if="!changes.length">暂无修改</p>
            <button v-for="p in changes" :key="p.key" class="record" @click="navigate(p.field)">
              <span>{{ p.field.monster }}</span><span>{{ p.field.label }}</span>
              <s>{{ p.before }}</s><ArrowRight /><strong>{{ p.value || '空值' }}</strong>
            </button>
          </template>
          <template v-else>
            <p v-if="!invalid.length"><CheckCircle2 />全部 33 项数值已通过校验</p>
            <button v-for="f in invalid" :key="f.key" class="record red" @click="navigate(f)">
              <span>{{ f.monster }}</span><span>{{ f.label }}</span>{{ errors.get(f.key) }}
            </button>
          </template>
        </div>
      </TabsRoot>
    </section>
    <footer>
      <span :title="project.directory">{{ project.directory }}</span><span class="spacer"></span>
      <span>5 类怪物 · 33 项数值</span>
      <span :class="errors.size ? 'red' : 'accent'"><component :is="errors.size ? CircleAlert : CheckCircle2" />{{ errors.size ? errors.size + ' 项错误' : '校验通过' }}</span>
    </footer>
  </main>
  <DialogRoot :open="!!modal" @update:open="!$event && (modal = '')">
    <DialogPortal>
      <DialogOverlay class="shade" />
      <DialogContent class="dialog" @close-auto-focus.prevent="grid?.focus()">
        <DialogTitle>{{ modal === 'export' ? '导出前核对' : '草稿尚未保存' }}</DialogTitle>
        <DialogDescription v-if="modal === 'export'">
          将替换 {{ project.directory }}/data/monsters.json，共 {{ changes.length }} 项修改。
        </DialogDescription>
        <DialogDescription v-else>继续将丢弃未保存的修改。可先取消并保存本机草稿。</DialogDescription>
        <div v-if="modal === 'export'" class="diff">
          <div v-for="p in changes" :key="p.key" class="record">
            <span>{{ p.field.monster }}</span><span>{{ p.field.label }}</span>
            <s>{{ p.before }}</s><ArrowRight /><strong>{{ p.value }}</strong><small>{{ p.field.unit }}</small>
          </div>
        </div>
        <div class="actions">
          <button @click="modal = ''">取消</button>
          <button class="primary" @click="confirm">{{ modal === 'export' ? '确认导出' : '放弃未保存修改并继续' }}</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
