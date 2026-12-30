import { createApp } from 'vue'
import type { BalanceApi } from '../../shared/project'
import App from './App.vue'
import { appearance, applyAppearance } from './appearance'

declare global {
  interface Window { balance: BalanceApi }
}

async function start() {
  applyAppearance(await window.balance.getAppearance().catch(() => appearance.value))
  createApp(App).mount('#app')
}
void start()
