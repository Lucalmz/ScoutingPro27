import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './assets/main.css'

import { i18n } from './i18n'
import { useUserStore } from './stores/user'
import { installScoutingSyncRuntime } from './services/scoutingSync/adapters'
import { initDevLogClientIfLeased } from './services/devLogClient'
import { registerPwaServiceWorker } from './utils/pwaUpdater'
import { installLiquidOriginTracker } from './utils/liquidOrigin'
import { vLiquidBloom } from './directives/liquidBloom'
import { initAndroidShellIntegration } from './utils/androidBridge'

installLiquidOriginTracker()

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
installScoutingSyncRuntime()
initDevLogClientIfLeased()
useUserStore().restoreFromCache()

app.use(router)
app.use(i18n)
app.directive('liquid-bloom', vLiquidBloom)

app.mount('#app')

initAndroidShellIntegration(router)
registerPwaServiceWorker()
