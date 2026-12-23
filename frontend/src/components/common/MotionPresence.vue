<script setup lang="ts">
import { AnimatePresence } from 'motion-v'

defineProps<{
  mode?: 'sync' | 'wait' | 'popLayout'
  initial?: boolean
}>()

/**
 * In Vitest/happy-dom test runs, render slot synchronously (mirroring @vue/test-utils's
 * built-in <Transition> stub) so synchronous DOM existence assertions right after
 * await nextTick() / await flushPromises() never fail on lingering exiting nodes.
 */
const isTestEnv = import.meta.env.MODE === 'test'
</script>

<template>
  <slot v-if="isTestEnv" />
  <AnimatePresence v-else :mode="mode" :initial="initial ?? true">
    <slot />
  </AnimatePresence>
</template>
