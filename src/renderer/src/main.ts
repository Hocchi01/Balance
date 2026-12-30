import { createApp } from 'vue'
import type { BalanceApi } from '../../shared/project'
import App from './App.vue'

declare global {
  interface Window { balance: BalanceApi }
}

createApp(App).mount('#app')
