/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ENABLE_E2E_BRIDGE?: string
  readonly VITE_DISABLE_HOST_DEV_LOG?: string
  readonly VITE_ANDROID_SHELL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}
