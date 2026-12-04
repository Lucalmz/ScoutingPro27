import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './assets/main.css'

import { i18n } from './i18n'
import { useUserStore } from './stores/user'
import { installScoutingSyncRuntime } from './services/scoutingSync/adapters'
import { registerPwaServiceWorker } from './utils/pwaUpdater'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
installScoutingSyncRuntime()
useUserStore().restoreFromCache()

app.use(router)
app.use(i18n)

app.mount('#app')

registerPwaServiceWorker()
