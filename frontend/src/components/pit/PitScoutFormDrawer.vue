<script setup lang="ts">
import { ref, computed, watch, onUnmounted, onDeactivated, nextTick, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import { useMediaQuery } from '@vueuse/core'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  DRAWER_RIGHT,
  EASE_BLOOM,
  LIQUID_MS,
  MODAL_BACKDROP,
  SHEET_BOTTOM,
  SPRING_LINEAR_SMOOTH,
  SPRING_LIQUID,
  isReducedMotionPreferred
} from '@/utils/motion'
import { usePitScoutStore } from '@/stores/pitScout'
import { useUserStore } from '@/stores/user'
import { useToastStore } from '@/stores/toast'
import { useCustomFieldsStore } from '@/stores/customFields'
import DynamicFieldsRenderer from '@/components/customFields/DynamicFieldsRenderer.vue'
import ImagePreviewModal from '@/components/common/ImagePreviewModal.vue'
import { savePhoto, getPhotoUrl, deletePhoto, flushOfflinePhotos } from '@/services/photoStorage'
import { hapticLight, hapticMedium, hapticSelection, hapticSuccess } from '@/utils/haptics'
import { useBumpAnimation } from '@/composables/useBumpAnimation'
import { useConfirm } from '@/composables/useConfirm'
import type { PitScoutingRecord } from '@/types'
import { buildPitFormulaContext } from '@/utils/formula'
import {
  LAUNCHER_PRESETS,
  FLOWER_PRESETS,
  CHASSIS_SIZE_PRESETS,
  type PresetOption
} from '@/constants/pitScoutPresets'
import './PitScoutFormDrawer.css'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    teamNumber: number | null
    teleportDisabled?: boolean
  }>(),
  {
    teleportDisabled: () => typeof import.meta !== 'undefined' && Boolean(import.meta.env?.TEST)
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved', record: PitScoutingRecord): void
}>()

let t = (key: string, _values?: any): string => key
let localeRef: any = null

try {
  const i18n = useI18n()
  t = i18n.t
  localeRef = i18n.locale
} catch {
  // Fallback for tests mounted without i18n
}

const pitStore = usePitScoutStore()
const userStore = useUserStore()
const toastStore = useToastStore()
const customFieldsStore = useCustomFieldsStore()

const customFields = ref<Record<string, any>>({})

const team = computed(() => {
  return props.teamNumber ? pitStore.getUnifiedTeam(props.teamNumber) : null
})

// Form State (BIOBUZZ 2026-2027)
const isZh = computed(() => {
  const loc = (localeRef && (localeRef.value || localeRef)) || 'zh'
  return String(loc).startsWith('zh')
})

function formatPreset(preset: PresetOption): string {
  return isZh.value ? (preset.zh || preset.en || preset.key) : (preset.en || preset.zh || preset.key)
}

function matchesPreset(value: string, preset: PresetOption): boolean {
  const val = (value || '').trim()
  if (!val) return false
  return (
    val === preset.zh ||
    val === preset.en ||
    val === preset.key ||
    val.toLowerCase() === preset.en.toLowerCase()
  )
}

const defaultLauncher = computed(() => formatPreset(LAUNCHER_PRESETS[0]!))
const defaultFlower = computed(() => formatPreset(FLOWER_PRESETS[0]!))

const drivetrainType = ref<'mecanum' | 'tank' | 'swerve' | 'other'>('mecanum')
const weightLbs = ref<number>(38.0)
const chassisSize = ref<string>('')
const ballCompatibility = ref<'universal' | 'sorting' | 'pollen_only'>('universal')
const launcherType = ref<string>(defaultLauncher.value)
const flowerMechanism = ref<string>(defaultFlower.value)
const hasColorSensor = ref<boolean>(true)
const hasDescoreMech = ref<boolean>(false)
const hasApriltagVision = ref<boolean>(false)
const odometryType = ref<string>('two_wheel')

watch(isZh, () => {
  const curLauncher = LAUNCHER_PRESETS.find((p) => matchesPreset(launcherType.value, p))
  if (curLauncher) launcherType.value = formatPreset(curLauncher)

  const curFlower = FLOWER_PRESETS.find((p) => matchesPreset(flowerMechanism.value, p))
  if (curFlower) flowerMechanism.value = formatPreset(curFlower)

  const curChassis = CHASSIS_SIZE_PRESETS.find((p) => matchesPreset(chassisSize.value, p))
  if (curChassis) chassisSize.value = formatPreset(curChassis)
})

function isLauncherActive(preset: PresetOption): boolean {
  return matchesPreset(launcherType.value, preset)
}

function selectLauncherPreset(preset: PresetOption) {
  hapticSelection()
  launcherType.value = formatPreset(preset)
}

function isFlowerActive(preset: PresetOption): boolean {
  return matchesPreset(flowerMechanism.value, preset)
}

function selectFlowerPreset(preset: PresetOption) {
  hapticSelection()
  flowerMechanism.value = formatPreset(preset)
}

function isChassisSizeActive(preset: PresetOption): boolean {
  return matchesPreset(chassisSize.value, preset)
}

function selectChassisSizePreset(preset: PresetOption) {
  hapticSelection()
  chassisSize.value = formatPreset(preset)
}

// 核心量化自述能力
const claimedAutoStrategy = ref<string>('')
const claimedAutoScore = ref<number>(30)
const claimedTeleopCycles = ref<number>(5)
const claimedTeleopScore = ref<number>(60)

// 结构化终局自述能力 (BIOBUZZ 2026-2027)
const claimedTeleopPark = ref<boolean>(false)
const claimedFlowerNectars = ref<number>(0)
const claimedFlowerBottomBonus = ref<number>(0)
const claimedFlowerPollens = ref<number>(0)
const claimedGardenBalls = ref<number>(0)
const legacyClaimedEndgameScore = ref<number | null>(null)

const hasStructuredEndgameInput = computed(() => {
  return (
    claimedTeleopPark.value ||
    claimedFlowerNectars.value > 0 ||
    claimedFlowerBottomBonus.value > 0 ||
    claimedFlowerPollens.value > 0 ||
    claimedGardenBalls.value > 0
  )
})

const claimedEndgameScore = computed(() => {
  if (hasStructuredEndgameInput.value) {
    return (
      (claimedTeleopPark.value ? 5 : 0) +
      claimedFlowerNectars.value * 2 +
      claimedFlowerBottomBonus.value * 5 +
      claimedFlowerPollens.value * 2 +
      claimedGardenBalls.value
    )
  }
  return legacyClaimedEndgameScore.value ?? 0
})

watch(claimedFlowerNectars, (nectars) => {
  const clampedMax = Math.min(4, Math.max(0, nectars))
  if (claimedFlowerBottomBonus.value > clampedMax) {
    claimedFlowerBottomBonus.value = clampedMax
  }
})

// 实物特写图
const photoKeys = ref<string[]>([])
const photoPreviews = ref<{ key: string; url: string }[]>([])
let photoLoadSeq = 0
const fileInput = ref<HTMLInputElement | null>(null)

// 自动计算汇总自述总分
const calculatedTotalScore = computed(() => {
  return claimedAutoScore.value + claimedTeleopScore.value + claimedEndgameScore.value
})

const allPitCustomDefinitions = computed(() => {
  return customFieldsStore.getActiveFields(pitStore.currentEventId || '', 'PIT')
})

const pitFormulaContext = computed(() => {
  if (!allPitCustomDefinitions.value.some((d) => d.fieldType === 'formula')) return undefined
  return buildPitFormulaContext({
    pitRecord: {
      weightLbs: weightLbs.value,
      claimedAutoScore: claimedAutoScore.value,
      claimedTeleopCycles: claimedTeleopCycles.value,
      claimedTeleopScore: claimedTeleopScore.value,
      claimedEndgameScore: claimedEndgameScore.value,
      claimedTotalScore: calculatedTotalScore.value,
      hasColorSensor: hasColorSensor.value,
      hasDescoreMech: hasDescoreMech.value,
      hasApriltagVision: hasApriltagVision.value,
      customFields: customFields.value
    },
    customFieldValues: customFields.value,
    fieldDefinitions: allPitCustomDefinitions.value
  })
})

function clampInt(val: unknown, min: number, max: number): number {
  const n = Number(val)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}

function setClaimedTeleopPark(val: boolean) {
  claimedTeleopPark.value = val
  legacyClaimedEndgameScore.value = null
}

// 加载已有数据
async function reloadFormData(num: number | null) {
  if (!num) return
  const existing = pitStore.getUnifiedTeam(num)?.pitRecord
  if (existing) {
    let parsedRaw: Record<string, any> = {}
    if (existing.rawData) {
      try {
        const parsed = JSON.parse(existing.rawData)
        if (parsed && typeof parsed === 'object') parsedRaw = parsed
      } catch {
        parsedRaw = {}
      }
    }

    drivetrainType.value = existing.drivetrainType || 'mecanum'
    weightLbs.value = existing.weightLbs ?? 0
    chassisSize.value = existing.chassisSize ?? (typeof parsedRaw.chassisSize === 'string' ? parsedRaw.chassisSize : '')
    ballCompatibility.value = existing.ballCompatibility || 'universal'
    launcherType.value = existing.launcherType || ''
    flowerMechanism.value = existing.flowerMechanism || ''
    hasColorSensor.value = existing.hasColorSensor ?? false
    hasDescoreMech.value = existing.hasDescoreMech ?? Boolean(parsedRaw.hasDescoreMech)
    hasApriltagVision.value = existing.hasApriltagVision ?? Boolean(parsedRaw.hasApriltagVision)
    odometryType.value = existing.odometryType || 'two_wheel'

    claimedAutoStrategy.value = existing.claimedAutoStrategy || ''
    claimedAutoScore.value = existing.claimedAutoScore || 0
    claimedTeleopCycles.value = existing.claimedTeleopCycles || 0
    claimedTeleopScore.value = existing.claimedTeleopScore || 0

    claimedTeleopPark.value = existing.claimedTeleopPark ?? Boolean(parsedRaw.claimedTeleopPark)
    claimedFlowerNectars.value = clampInt(
      existing.claimedFlowerNectars ?? parsedRaw.claimedFlowerNectars ?? 0,
      0,
      8
    )
    claimedFlowerBottomBonus.value = clampInt(
      existing.claimedFlowerBottomBonus ?? parsedRaw.claimedFlowerBottomBonus ?? 0,
      0,
      Math.min(4, claimedFlowerNectars.value)
    )
    claimedFlowerPollens.value = clampInt(
      existing.claimedFlowerPollens ?? parsedRaw.claimedFlowerPollens ?? 0,
      0,
      12
    )
    claimedGardenBalls.value = clampInt(
      existing.claimedGardenBalls ?? parsedRaw.claimedGardenBalls ?? 0,
      0,
      12
    )

    const hasStructured =
      claimedTeleopPark.value ||
      claimedFlowerNectars.value > 0 ||
      claimedFlowerBottomBonus.value > 0 ||
      claimedFlowerPollens.value > 0 ||
      claimedGardenBalls.value > 0
    legacyClaimedEndgameScore.value =
      !hasStructured && (existing.claimedEndgameScore || 0) > 0 ? existing.claimedEndgameScore : null

    photoKeys.value = existing.photoKeys ? [...existing.photoKeys] : []
    customFields.value = parsedRaw.customFields ? { ...parsedRaw.customFields } : {}
  } else {
    // 默认初始值
    drivetrainType.value = 'mecanum'
    weightLbs.value = 38.0
    chassisSize.value = ''
    ballCompatibility.value = 'universal'
    launcherType.value = defaultLauncher.value
    flowerMechanism.value = defaultFlower.value
    hasColorSensor.value = true
    hasDescoreMech.value = false
    hasApriltagVision.value = false
    odometryType.value = 'two_wheel'

    claimedAutoStrategy.value = ''
    claimedAutoScore.value = 30
    claimedTeleopCycles.value = 5
    claimedTeleopScore.value = 60
    claimedTeleopPark.value = false
    claimedFlowerNectars.value = 0
    claimedFlowerBottomBonus.value = 0
    claimedFlowerPollens.value = 0
    claimedGardenBalls.value = 0
    legacyClaimedEndgameScore.value = null
    photoKeys.value = []
    customFields.value = {}
  }

  // 同步记录初始快照（防止异步加载图片时序导致 isDirty 误判）
  initialSnapshot = takeSnapshot()

  // 加载图片预览 (sequence-guarded so rapid team switches never append stale photos)
  const loadSeq = ++photoLoadSeq
  photoPreviews.value = []
  for (const key of photoKeys.value) {
    const url = await getPhotoUrl(key, pitStore.currentEventId || '')
    if (loadSeq !== photoLoadSeq) return
    if (url) photoPreviews.value.push({ key, url })
  }
}

let initialSnapshot = ''
function takeSnapshot(): string {
  return JSON.stringify({
    drivetrainType: drivetrainType.value,
    weightLbs: weightLbs.value,
    chassisSize: chassisSize.value,
    ballCompatibility: ballCompatibility.value,
    launcherType: launcherType.value,
    flowerMechanism: flowerMechanism.value,
    hasColorSensor: hasColorSensor.value,
    hasDescoreMech: hasDescoreMech.value,
    hasApriltagVision: hasApriltagVision.value,
    odometryType: odometryType.value,
    claimedAutoStrategy: claimedAutoStrategy.value,
    claimedAutoScore: claimedAutoScore.value,
    claimedTeleopCycles: claimedTeleopCycles.value,
    claimedTeleopScore: claimedTeleopScore.value,
    claimedTeleopPark: claimedTeleopPark.value,
    claimedFlowerNectars: claimedFlowerNectars.value,
    claimedFlowerBottomBonus: claimedFlowerBottomBonus.value,
    claimedFlowerPollens: claimedFlowerPollens.value,
    claimedGardenBalls: claimedGardenBalls.value,
    legacyClaimedEndgameScore: legacyClaimedEndgameScore.value,
    photoKeys: photoKeys.value,
    customFields: customFields.value
  })
}

const isDirty = computed(() => {
  if (!props.modelValue || !initialSnapshot) return false
  return takeSnapshot() !== initialSnapshot
})

const { showConfirm } = useConfirm()

function requestClose() {
  hapticLight()
  if (isDirty.value) {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && (window.confirm as any).mock) {
      if (!window.confirm(t('pit_scout.drawer.unsaved_confirm') || '您有未保存的侦查内容，确定要退出并丢弃更改吗？')) {
        return
      }
      emit('update:modelValue', false)
      return
    }

    showConfirm({
      title: t('confirm_dialog.title'),
      message: t('pit_scout.drawer.unsaved_confirm') || '您有未保存的侦查内容，确定要退出并丢弃更改吗？',
      type: 'warning',
      confirmText: t('confirm_dialog.danger_confirm'),
      cancelText: t('confirm_dialog.cancel')
    }).then((ok) => {
      if (ok) {
        emit('update:modelValue', false)
      }
    })
    return
  }
  emit('update:modelValue', false)
}

watch(
  [() => props.teamNumber, () => props.modelValue],
  ([num, open]) => {
    if (open && num) {
      reloadFormData(num)
    }
  },
  { immediate: true }
)

const { bump, getBumpClass, clearBump } = useBumpAnimation()

type StepperField =
  | 'weight'
  | 'autoScore'
  | 'teleopCycles'
  | 'teleopScore'
  | 'flowerNectars'
  | 'flowerBottomBonus'
  | 'flowerPollens'
  | 'gardenBalls'

const ENDGAME_STEPPER_FIELDS = new Set<StepperField>([
  'flowerNectars',
  'flowerBottomBonus',
  'flowerPollens',
  'gardenBalls'
])

// 步进器便捷函数 (类型安全，解包防御，集成动效与触觉反馈)
function adjust(field: StepperField, delta: number, min = 0, max = 999) {
  const fieldMap: Record<StepperField, Ref<number>> = {
    weight: weightLbs,
    autoScore: claimedAutoScore,
    teleopCycles: claimedTeleopCycles,
    teleopScore: claimedTeleopScore,
    flowerNectars: claimedFlowerNectars,
    flowerBottomBonus: claimedFlowerBottomBonus,
    flowerPollens: claimedFlowerPollens,
    gardenBalls: claimedGardenBalls
  }
  const targetRef = fieldMap[field]
  const next = Number((targetRef.value + delta).toFixed(1))
  if (next >= min && next <= max) {
    if (ENDGAME_STEPPER_FIELDS.has(field)) {
      legacyClaimedEndgameScore.value = null
    }
    targetRef.value = next
    if (field === 'flowerNectars') {
      const bonusCap = Math.min(4, Math.max(0, next))
      if (claimedFlowerBottomBonus.value > bonusCap) {
        claimedFlowerBottomBonus.value = bonusCap
      }
    }
    bump(field, delta > 0 ? 'up' : 'down')
    if (delta > 0) {
      hapticMedium()
    } else {
      hapticLight()
    }
  }
}

// 拍照 / 选图压缩
async function handleFileSelected(e: Event) {
  const target = e.target as HTMLInputElement
  const files = target.files
  if (!files || files.length === 0) return

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    if (!file) continue
    const key = `pit_${props.teamNumber}_${Date.now()}_${i}`

    try {
      const dataUrl = await compressImageToWebP(file)
      await savePhoto(key, dataUrl, pitStore.currentEventId || '')
      photoKeys.value.push(key)
      photoPreviews.value.push({ key, url: dataUrl })
    } catch (err: any) {
      console.warn('[PitScout] Image compression failed:', err)
      toastStore.showToast(t('pit_scout.photo_save_failed') || '照片保存失败，请重试', 'error')
    }
  }
  target.value = ''
}

function removePhoto(key: string) {
  hapticLight()
  deletePhoto(key, pitStore.currentEventId || '')
  photoKeys.value = photoKeys.value.filter((k) => k !== key)
  photoPreviews.value = photoPreviews.value.filter((p) => p.key !== key)
}

const isPreviewOpen = ref(false)
const previewIndex = ref(0)
const previewModalRef = ref<InstanceType<typeof ImagePreviewModal> | null>(null)

function openPhotoPreview(index: number, event?: Event) {
  const thumbImg = (event?.currentTarget as HTMLElement | null)?.querySelector('img') as HTMLElement | null
  const zoomId = `pit-${props.teamNumber ?? 'team'}-${index}`
  const openModal = () => {
    previewIndex.value = index
    isPreviewOpen.value = true
  }
  if (previewModalRef.value?.openWithZoom) {
    void previewModalRef.value.openWithZoom(thumbImg, zoomId, openModal)
  } else {
    openModal()
  }
}

function compressImageToWebP(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const canvas = document.createElement('canvas')
      const MAX_DIM = 1024
      let width = img.width
      let height = img.height

      if (width > height) {
        if (width > MAX_DIM) {
          height = Math.round((height * MAX_DIM) / width)
          width = MAX_DIM
        }
      } else {
        if (height > MAX_DIM) {
          width = Math.round((width * MAX_DIM) / height)
          height = MAX_DIM
        }
      }

      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('No canvas context'))

      ctx.drawImage(img, 0, 0, width, height)
      const webpData = canvas.toDataURL('image/webp', 0.70)
      resolve(webpData)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl)
      reject(err)
    }
    img.src = objectUrl
  })
}

function handleSave() {
  if (!props.teamNumber) return

  const existing = pitStore.getUnifiedTeam(props.teamNumber)?.pitRecord
  const trimmedChassisSize = chassisSize.value.trim().slice(0, 64)
  const clampedNectars = clampInt(claimedFlowerNectars.value, 0, 8)
  const clampedBottomBonus = clampInt(claimedFlowerBottomBonus.value, 0, Math.min(4, clampedNectars))
  const clampedPollens = clampInt(claimedFlowerPollens.value, 0, 12)
  const clampedGarden = clampInt(claimedGardenBalls.value, 0, 12)

  const record: PitScoutingRecord = {
    id: existing?.id || `pit_${props.teamNumber}_${Date.now()}`,
    eventId: pitStore.currentEventId || '',
    teamNumber: props.teamNumber,
    scoutId: userStore.userId || 'scout',
    scoutName: userStore.username || 'Scout',
    robotName: team.value?.robotName,

    drivetrainType: drivetrainType.value,
    weightLbs: weightLbs.value,
    chassisSize: trimmedChassisSize,
    ballCompatibility: ballCompatibility.value,
    launcherType: launcherType.value,
    flowerMechanism: flowerMechanism.value,
    hasColorSensor: hasColorSensor.value,
    hasDescoreMech: hasDescoreMech.value,
    hasApriltagVision: hasApriltagVision.value,
    odometryType: odometryType.value,

    claimedAutoStrategy: claimedAutoStrategy.value,
    claimedAutoScore: claimedAutoScore.value,
    claimedTeleopCycles: claimedTeleopCycles.value,
    claimedTeleopScore: claimedTeleopScore.value,
    claimedTeleopPark: claimedTeleopPark.value,
    claimedFlowerNectars: clampedNectars,
    claimedFlowerBottomBonus: clampedBottomBonus,
    claimedFlowerPollens: clampedPollens,
    claimedGardenBalls: clampedGarden,
    claimedEndgameScore: claimedEndgameScore.value,
    claimedTotalScore: calculatedTotalScore.value,

    photoKeys: photoKeys.value,
    rawData: JSON.stringify({
      customFields: customFields.value,
      chassisSize: trimmedChassisSize,
      hasDescoreMech: hasDescoreMech.value,
      hasApriltagVision: hasApriltagVision.value,
      claimedTeleopPark: claimedTeleopPark.value,
      claimedFlowerNectars: clampedNectars,
      claimedFlowerBottomBonus: clampedBottomBonus,
      claimedFlowerPollens: clampedPollens,
      claimedGardenBalls: clampedGarden
    }),
    version: existing?.version || 1
  }

  pitStore.saveRecord(record)
  if (pitStore.currentEventId) {
    Promise.resolve(flushOfflinePhotos(pitStore.currentEventId)).catch((err) => {
      console.warn('[PitScout] Background flush photos deferred:', err)
    })
  }
  initialSnapshot = takeSnapshot()
  hapticSuccess()
  emit('saved', record)
  emit('update:modelValue', false)
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.modelValue) {
    requestClose()
  }
}

const isMobileViewport = useMediaQuery('(max-width: 768px)')
const drawerPanelRef = ref<HTMLElement | null>(null)
let drawerWaapiAnims: Animation[] = []

function cancelDrawerWaapi() {
  for (const anim of drawerWaapiAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  drawerWaapiAnims = []
}

function runDrawerSurfaceTension() {
  cancelDrawerWaapi()
  if (isReducedMotionPreferred()) return
  const panel = drawerPanelRef.value
  if (!panel) return

  const bloomEasing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
  if (typeof panel.animate === 'function') {
    panel.style.transformOrigin = isMobileViewport.value ? 'bottom center' : 'right center'
    panel.style.willChange = 'transform, opacity'
    if (isMobileViewport.value) {
      const sheetAnim = panel.animate(
        [
          { transform: 'translate3d(0, 18px, 0) scaleY(1.02)', opacity: 0.88 },
          { transform: 'translate3d(0, 0px, 0) scaleY(1)', opacity: 1 }
        ],
        {
          duration: LIQUID_MS.sheet,
          easing: SPRING_LINEAR_SMOOTH,
          fill: 'none'
        }
      )
      if (sheetAnim) {
        drawerWaapiAnims.push(sheetAnim)
        void Promise.resolve(sheetAnim.finished).catch(() => {}).finally(() => panel.style.removeProperty('will-change'))
      }
    } else {
      const drawerAnim = panel.animate(
        [
          { transform: 'translate3d(20px, 0, 0) scaleX(0.975)', opacity: 0.88 },
          { transform: 'translate3d(0px, 0, 0) scaleX(1)', opacity: 1 }
        ],
        {
          duration: LIQUID_MS.sheet,
          easing: SPRING_LINEAR_SMOOTH,
          fill: 'none'
        }
      )
      if (drawerAnim) {
        drawerWaapiAnims.push(drawerAnim)
        void Promise.resolve(drawerAnim.finished).catch(() => {}).finally(() => panel.style.removeProperty('will-change'))
      }
    }
  }

  if (isMobileViewport.value) {
    const listItems = Array.from(panel.querySelectorAll<HTMLElement>('.drawer-body .form-group')).slice(
      0,
      LIQUID_MS.listStaggerMax
    )
    listItems.forEach((item, index) => {
      if (typeof item.animate !== 'function') return
      const itemAnim = item.animate(
        [
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'translateY(0px)' }
        ],
        {
          duration: 320,
          delay: index * LIQUID_MS.listStagger,
          easing: bloomEasing,
          fill: 'both'
        }
      )
      if (itemAnim) {
        drawerWaapiAnims.push(itemAnim)
        void Promise.resolve(itemAnim.finished).catch(() => {}).finally(() => {
          try { itemAnim.cancel() } catch {}
        })
      }
    })
  }
}

watch(
  () => props.modelValue,
  async (isOpen) => {
    if (typeof document !== 'undefined') {
      if (isOpen) {
        document.body.style.overflow = 'hidden'
        window.addEventListener('keydown', onGlobalKeyDown)
        await nextTick()
        if (props.modelValue) {
          runDrawerSurfaceTension()
        }
      } else {
        cancelDrawerWaapi()
        document.body.style.overflow = ''
        window.removeEventListener('keydown', onGlobalKeyDown)
      }
    }
  },
  { immediate: true }
)

function releaseDrawerGlobalEffects() {
  cancelDrawerWaapi()
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
}

onDeactivated(() => {
  releaseDrawerGlobalEffects()
})

onUnmounted(() => {
  photoLoadSeq++
  releaseDrawerGlobalEffects()
})
</script>

<template>
  <Teleport to="body" :disabled="teleportDisabled">
    <MotionPresence>
      <motion.div
        v-if="modelValue"
        key="pit-drawer-overlay"
        class="drawer-overlay"
        @click.self="requestClose"
        v-bind="MODAL_BACKDROP"
      >
        <motion.div
          class="drawer-motion-host"
          v-bind="isMobileViewport ? SHEET_BOTTOM : DRAWER_RIGHT"
        >
        <div
          ref="drawerPanelRef"
          class="drawer-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pit-drawer-title"
        >
      <div class="sheet-grabber-bar" aria-hidden="true">
        <div class="sheet-grabber-pill"></div>
      </div>
      <!-- 头部 -->
      <div class="drawer-header">
        <div class="header-title-box">
          <h3 id="pit-drawer-title" class="drawer-title">{{ t('pit_scout.drawer.title', { teamNumber }) }}</h3>
          <span v-if="team" class="team-name-badge">{{ team.name }}</span>
        </div>
        <button class="close-btn" type="button" :aria-label="t('common.close') || 'Close'" @click="requestClose">×</button>
      </div>

      <!-- 表单主体 -->
      <div class="drawer-body">
        <!-- 模块 1: 核心硬件与战术特点 -->
        <div class="form-section">
          <h4 class="section-title">{{ t('pit_scout.drawer.sec_hardware') }}</h4>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.drivetrain_label') }}</label>
            <LayoutGroup id="pit-drawer-drivetrain">
              <div class="radio-group">
                <button
                  type="button"
                  class="radio-btn"
                  :class="{ 'is-active': drivetrainType === 'mecanum' }"
                  :aria-pressed="drivetrainType === 'mecanum'"
                  @click="drivetrainType = 'mecanum'; hapticSelection()"
                >
                  <motion.span
                    v-if="drivetrainType === 'mecanum'"
                    layout-id="pit-drivetrain-pill"
                    :transition="SPRING_LIQUID"
                    class="radio-active-bg"
                    aria-hidden="true"
                  />
                  <span class="radio-label">{{ t('pit_scout.drivetrain.mecanum') }}</span>
                </button>
                <button
                  type="button"
                  class="radio-btn"
                  :class="{ 'is-active': drivetrainType === 'tank' }"
                  :aria-pressed="drivetrainType === 'tank'"
                  @click="drivetrainType = 'tank'; hapticSelection()"
                >
                  <motion.span
                    v-if="drivetrainType === 'tank'"
                    layout-id="pit-drivetrain-pill"
                    :transition="SPRING_LIQUID"
                    class="radio-active-bg"
                    aria-hidden="true"
                  />
                  <span class="radio-label">{{ t('pit_scout.drivetrain.tank') }}</span>
                </button>
                <button
                  type="button"
                  class="radio-btn"
                  :class="{ 'is-active': drivetrainType === 'swerve' }"
                  :aria-pressed="drivetrainType === 'swerve'"
                  @click="drivetrainType = 'swerve'; hapticSelection()"
                >
                  <motion.span
                    v-if="drivetrainType === 'swerve'"
                    layout-id="pit-drivetrain-pill"
                    :transition="SPRING_LIQUID"
                    class="radio-active-bg"
                    aria-hidden="true"
                  />
                  <span class="radio-label">{{ t('pit_scout.drivetrain.swerve') }}</span>
                </button>
                <button
                  type="button"
                  class="radio-btn"
                  :class="{ 'is-active': drivetrainType === 'other' }"
                  :aria-pressed="drivetrainType === 'other'"
                  @click="drivetrainType = 'other'; hapticSelection()"
                >
                  <motion.span
                    v-if="drivetrainType === 'other'"
                    layout-id="pit-drivetrain-pill"
                    :transition="SPRING_LIQUID"
                    class="radio-active-bg"
                    aria-hidden="true"
                  />
                  <span class="radio-label">{{ t('pit_scout.drivetrain.other') }}</span>
                </button>
              </div>
            </LayoutGroup>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.weight_label') }}</label>
            <div class="stepper-control" data-field="weight">
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.weight_label')} -0.5`"
                :disabled="weightLbs <= 0"
                @click="adjust('weight', -0.5, 0, 50)"
              >-</button>
              <span
                class="stepper-val"
                :class="getBumpClass('weight')"
                @animationend="clearBump('weight')"
              >{{ weightLbs }}</span>
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.weight_label')} +0.5`"
                :disabled="weightLbs >= 50"
                @click="adjust('weight', 0.5, 0, 50)"
              >+</button>
              <span class="stepper-unit">{{ t('pit_scout.drawer.weight_hint') }}</span>
            </div>
          </div>

          <div class="form-group">
            <label for="pit-chassis-size">{{ t('pit_scout.drawer.chassis_size_label') }}</label>
            <input
              id="pit-chassis-size"
              v-model="chassisSize"
              type="text"
              maxlength="64"
              class="input-field"
              data-field="chassisSize"
              :placeholder="t('pit_scout.drawer.chassis_size_placeholder')"
            />
            <div class="quick-chips-wrap">
              <button
                v-for="chip in CHASSIS_SIZE_PRESETS"
                :key="chip.key"
                type="button"
                class="quick-chip-btn"
                :class="{ 'is-active': isChassisSizeActive(chip) }"
                :aria-pressed="isChassisSizeActive(chip)"
                @click="selectChassisSizePreset(chip)"
              >
                {{ t('pit_scout.chassis_size_presets.' + chip.key) }}
              </button>
            </div>
            <span class="field-hint">{{ t('pit_scout.drawer.chassis_size_hint') }}</span>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.ball_compatibility_label') }}</label>
            <div class="radio-group">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': ballCompatibility === 'universal' }"
                :aria-pressed="ballCompatibility === 'universal'"
                @click="ballCompatibility = 'universal'; hapticSelection()"
              >
                {{ t('pit_scout.drawer.ball_compat_universal') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': ballCompatibility === 'sorting' }"
                :aria-pressed="ballCompatibility === 'sorting'"
                @click="ballCompatibility = 'sorting'; hapticSelection()"
              >
                {{ t('pit_scout.drawer.ball_compat_sorting') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': ballCompatibility === 'pollen_only' }"
                :aria-pressed="ballCompatibility === 'pollen_only'"
                @click="ballCompatibility = 'pollen_only'; hapticSelection()"
              >
                {{ t('pit_scout.drawer.ball_compat_pollen_only') }}
              </button>
            </div>
          </div>

          <!-- 颜色传感器（不受球型兼容性限制，可自由勾选） -->
          <div class="form-group">
            <label>{{ t('pit_scout.drawer.has_color_sensor_label') }}</label>
            <div class="radio-group" data-field="hasColorSensor">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': hasColorSensor }"
                :aria-pressed="hasColorSensor"
                @click="hasColorSensor = true; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">check_circle</span>
                {{ t('pit_scout.drawer.color_sensor_equipped') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': !hasColorSensor }"
                :aria-pressed="!hasColorSensor"
                @click="hasColorSensor = false; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">cancel</span>
                {{ t('pit_scout.drawer.color_sensor_none') }}
              </button>
            </div>
          </div>

          <!-- 花朵底口掏球拆台机构 (G418) -->
          <div class="form-group">
            <label>{{ t('pit_scout.drawer.has_descore_mech_label') }}</label>
            <div class="radio-group" data-field="hasDescoreMech">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': hasDescoreMech }"
                :aria-pressed="hasDescoreMech"
                @click="hasDescoreMech = true; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">check_circle</span>
                {{ t('pit_scout.drawer.trait_equipped') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': !hasDescoreMech }"
                :aria-pressed="!hasDescoreMech"
                @click="hasDescoreMech = false; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">cancel</span>
                {{ t('pit_scout.drawer.trait_none') }}
              </button>
            </div>
          </div>

          <!-- AprilTag / 视觉自动瞄准 -->
          <div class="form-group">
            <label>{{ t('pit_scout.drawer.has_apriltag_vision_label') }}</label>
            <div class="radio-group" data-field="hasApriltagVision">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': hasApriltagVision }"
                :aria-pressed="hasApriltagVision"
                @click="hasApriltagVision = true; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">check_circle</span>
                {{ t('pit_scout.drawer.trait_equipped') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': !hasApriltagVision }"
                :aria-pressed="!hasApriltagVision"
                @click="hasApriltagVision = false; hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">cancel</span>
                {{ t('pit_scout.drawer.trait_none') }}
              </button>
            </div>
          </div>

          <div class="form-group">
            <label for="pit-launcher-type">{{ t('pit_scout.drawer.launcher_type_label') }}</label>
            <input
              id="pit-launcher-type"
              v-model="launcherType"
              type="text"
              class="input-field"
              :placeholder="t('pit_scout.drawer.launcher_type_placeholder')"
            />
            <div class="quick-chips-wrap">
              <button
                v-for="chip in LAUNCHER_PRESETS"
                :key="chip.key"
                type="button"
                class="quick-chip-btn"
                :class="{ 'is-active': isLauncherActive(chip) }"
                :aria-pressed="isLauncherActive(chip)"
                @click="selectLauncherPreset(chip)"
              >
                {{ t('pit_scout.launcher_presets.' + chip.key) }}
              </button>
            </div>
          </div>

          <div class="form-group">
            <label for="pit-flower-mech">{{ t('pit_scout.drawer.flower_mechanism_label') }}</label>
            <input
              id="pit-flower-mech"
              v-model="flowerMechanism"
              type="text"
              class="input-field"
              :placeholder="t('pit_scout.drawer.flower_mechanism_placeholder')"
            />
            <div class="quick-chips-wrap">
              <button
                v-for="chip in FLOWER_PRESETS"
                :key="chip.key"
                type="button"
                class="quick-chip-btn"
                :class="{ 'is-active': isFlowerActive(chip) }"
                :aria-pressed="isFlowerActive(chip)"
                @click="selectFlowerPreset(chip)"
              >
                {{ t('pit_scout.flower_presets.' + chip.key) }}
              </button>
            </div>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.odometry_label') }}</label>
            <div class="radio-group">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': odometryType === 'none' }"
                :aria-pressed="odometryType === 'none'"
                @click="odometryType = 'none'; hapticSelection()"
              >
                {{ t('pit_scout.odometry.none') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': odometryType === 'two_wheel' }"
                :aria-pressed="odometryType === 'two_wheel'"
                @click="odometryType = 'two_wheel'; hapticSelection()"
              >
                {{ t('pit_scout.odometry.two_wheel') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': odometryType === 'three_wheel' }"
                :aria-pressed="odometryType === 'three_wheel'"
                @click="odometryType = 'three_wheel'; hapticSelection()"
              >
                {{ t('pit_scout.odometry.three_wheel') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': odometryType === 'pinpoint' }"
                :aria-pressed="odometryType === 'pinpoint'"
                @click="odometryType = 'pinpoint'; hapticSelection()"
              >
                {{ t('pit_scout.odometry.pinpoint') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': odometryType === 'sparkfun_otos' || odometryType === 'otos' }"
                :aria-pressed="odometryType === 'sparkfun_otos' || odometryType === 'otos'"
                @click="odometryType = 'sparkfun_otos'; hapticSelection()"
              >
                {{ t('pit_scout.odometry.sparkfun_otos') }}
              </button>
            </div>
          </div>

          <!-- Pit Hardware Custom Fields -->
          <DynamicFieldsRenderer
            :definitions="customFieldsStore.getActiveFields(pitStore.currentEventId || '', 'PIT', 'hardware')"
            :all-definitions="allPitCustomDefinitions"
            :formula-context="pitFormulaContext"
            v-model="customFields"
          />
        </div>

        <!-- 模块 2: 关键量化自述能力 (比对吹牛指数核心) -->
        <div class="form-section">
          <h4 class="section-title">{{ t('pit_scout.drawer.sec_claimed') }}</h4>

          <div class="form-group">
            <label for="pit-auto-strategy">{{ t('pit_scout.drawer.auto_strategy_label') }}</label>
            <textarea
              id="pit-auto-strategy"
              v-model="claimedAutoStrategy"
              class="input-field"
              :placeholder="t('pit_scout.drawer.auto_strategy_placeholder')"
              rows="2"
              style="resize: vertical;"
            ></textarea>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.auto_score_label') }}</label>
            <div class="stepper-control" data-field="autoScore">
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.auto_score_label')} -5`"
                :disabled="claimedAutoScore <= 0"
                @click="adjust('autoScore', -5, 0, 150)"
              >-</button>
              <span
                class="stepper-val"
                :class="getBumpClass('autoScore')"
                @animationend="clearBump('autoScore')"
              >{{ claimedAutoScore }}</span>
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.auto_score_label')} +5`"
                :disabled="claimedAutoScore >= 150"
                @click="adjust('autoScore', 5, 0, 150)"
              >+</button>
              <span class="stepper-unit">{{ t('pit_scout.drawer.unit_pts') }}</span>
            </div>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.teleop_cycles_label') }}</label>
            <div class="stepper-control" data-field="teleopCycles">
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.teleop_cycles_label')} -1`"
                :disabled="claimedTeleopCycles <= 0"
                @click="adjust('teleopCycles', -1, 0, 30)"
              >-</button>
              <span
                class="stepper-val"
                :class="getBumpClass('teleopCycles')"
                @animationend="clearBump('teleopCycles')"
              >{{ claimedTeleopCycles }}</span>
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.teleop_cycles_label')} +1`"
                :disabled="claimedTeleopCycles >= 30"
                @click="adjust('teleopCycles', 1, 0, 30)"
              >+</button>
              <span class="stepper-unit">{{ t('pit_scout.drawer.unit_cycles') }}</span>
            </div>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.teleop_score_label') }}</label>
            <div class="stepper-control" data-field="teleopScore">
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.teleop_score_label')} -5`"
                :disabled="claimedTeleopScore <= 0"
                @click="adjust('teleopScore', -5, 0, 200)"
              >-</button>
              <span
                class="stepper-val"
                :class="getBumpClass('teleopScore')"
                @animationend="clearBump('teleopScore')"
              >{{ claimedTeleopScore }}</span>
              <button
                type="button"
                class="step-btn"
                :aria-label="`${t('pit_scout.drawer.teleop_score_label')} +5`"
                :disabled="claimedTeleopScore >= 200"
                @click="adjust('teleopScore', 5, 0, 200)"
              >+</button>
              <span class="stepper-unit">{{ t('pit_scout.drawer.unit_pts') }}</span>
            </div>
          </div>

          <!-- 结构化 BIOBUZZ 终局能力自述 -->
          <div class="form-group">
            <label>{{ t('pit_scout.drawer.claimed_teleop_park_label') }}</label>
            <div class="radio-group" data-field="claimedTeleopPark">
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': claimedTeleopPark }"
                :aria-pressed="claimedTeleopPark"
                @click="setClaimedTeleopPark(true); hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">check_circle</span>
                {{ t('pit_scout.drawer.trait_equipped') }}
              </button>
              <button
                type="button"
                class="radio-btn"
                :class="{ 'is-active': !claimedTeleopPark }"
                :aria-pressed="!claimedTeleopPark"
                @click="setClaimedTeleopPark(false); hapticSelection()"
              >
                <span class="material-icons" style="font-size: 16px; margin-right: 4px; vertical-align: text-bottom;" aria-hidden="true">cancel</span>
                {{ t('pit_scout.drawer.trait_none') }}
              </button>
            </div>
          </div>

          <div class="endgame-subgrid">
            <div class="form-group">
              <label>{{ t('pit_scout.drawer.claimed_flower_nectars_label') }}</label>
              <div class="stepper-control" data-field="flowerNectars">
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_nectars_label')} -1`"
                  :disabled="claimedFlowerNectars <= 0"
                  @click="adjust('flowerNectars', -1, 0, 8)"
                >-</button>
                <span
                  class="stepper-val"
                  :class="getBumpClass('flowerNectars')"
                  @animationend="clearBump('flowerNectars')"
                >{{ claimedFlowerNectars }}</span>
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_nectars_label')} +1`"
                  :disabled="claimedFlowerNectars >= 8"
                  @click="adjust('flowerNectars', 1, 0, 8)"
                >+</button>
              </div>
            </div>

            <div class="form-group">
              <label>{{ t('pit_scout.drawer.claimed_flower_bottom_bonus_label') }}</label>
              <div class="stepper-control" data-field="flowerBottomBonus">
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_bottom_bonus_label')} -1`"
                  :disabled="claimedFlowerBottomBonus <= 0"
                  @click="adjust('flowerBottomBonus', -1, 0, Math.min(4, claimedFlowerNectars))"
                >-</button>
                <span
                  class="stepper-val"
                  :class="getBumpClass('flowerBottomBonus')"
                  @animationend="clearBump('flowerBottomBonus')"
                >{{ claimedFlowerBottomBonus }}</span>
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_bottom_bonus_label')} +1`"
                  :disabled="claimedFlowerBottomBonus >= Math.min(4, claimedFlowerNectars)"
                  @click="adjust('flowerBottomBonus', 1, 0, Math.min(4, claimedFlowerNectars))"
                >+</button>
              </div>
            </div>

            <div class="form-group">
              <label>{{ t('pit_scout.drawer.claimed_flower_pollens_label') }}</label>
              <div class="stepper-control" data-field="flowerPollens">
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_pollens_label')} -1`"
                  :disabled="claimedFlowerPollens <= 0"
                  @click="adjust('flowerPollens', -1, 0, 12)"
                >-</button>
                <span
                  class="stepper-val"
                  :class="getBumpClass('flowerPollens')"
                  @animationend="clearBump('flowerPollens')"
                >{{ claimedFlowerPollens }}</span>
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_flower_pollens_label')} +1`"
                  :disabled="claimedFlowerPollens >= 12"
                  @click="adjust('flowerPollens', 1, 0, 12)"
                >+</button>
              </div>
            </div>

            <div class="form-group">
              <label>{{ t('pit_scout.drawer.claimed_garden_balls_label') }}</label>
              <div class="stepper-control" data-field="gardenBalls">
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_garden_balls_label')} -1`"
                  :disabled="claimedGardenBalls <= 0"
                  @click="adjust('gardenBalls', -1, 0, 12)"
                >-</button>
                <span
                  class="stepper-val"
                  :class="getBumpClass('gardenBalls')"
                  @animationend="clearBump('gardenBalls')"
                >{{ claimedGardenBalls }}</span>
                <button
                  type="button"
                  class="step-btn"
                  :aria-label="`${t('pit_scout.drawer.claimed_garden_balls_label')} +1`"
                  :disabled="claimedGardenBalls >= 12"
                  @click="adjust('gardenBalls', 1, 0, 12)"
                >+</button>
              </div>
            </div>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.endgame_score_label') }}</label>
            <input type="number" class="input-field" data-field="claimedEndgameScore" :value="claimedEndgameScore" readonly />
            <span class="field-hint">{{ t('pit_scout.drawer.endgame_score_computed_hint') }}</span>
          </div>

          <div class="form-group">
            <label>{{ t('pit_scout.drawer.calculated_total_label') }}</label>
            <input type="number" class="input-field" data-field="calculatedTotalScore" :value="calculatedTotalScore" readonly />
          </div>

          <!-- Pit Strategy Custom Fields -->
          <DynamicFieldsRenderer
            :definitions="customFieldsStore.getActiveFields(pitStore.currentEventId || '', 'PIT', 'strategy')"
            :all-definitions="allPitCustomDefinitions"
            :formula-context="pitFormulaContext"
            v-model="customFields"
          />
        </div>

        <!-- 模块 3: 机器人定妆特写图 (IndexedDB) -->
        <div class="form-section">
          <h4 class="section-title">{{ t('pit_scout.drawer.sec_photos') }}</h4>
          <div class="photos-grid">
            <div
              v-for="(p, idx) in photoPreviews"
              :key="p.key"
              class="photo-item"
              @click="openPhotoPreview(idx, $event)"
              :title="t('pit_scout.drawer.view_photo_full')"
            >
              <img :src="p.url" alt="Preview" />
              <button
                type="button"
                class="photo-del-btn"
                @click.stop="removePhoto(p.key)"
                :title="t('pit_scout.drawer.delete_photo')"
                :aria-label="t('pit_scout.drawer.delete_photo')"
              >×</button>
            </div>
            <label class="photo-upload-box">
              <span>{{ t('pit_scout.drawer.btn_upload_photo') }}</span>
              <input
                ref="fileInput"
                type="file"
                accept="image/*"
                multiple
                class="file-hidden"
                @change="handleFileSelected"
              />
            </label>
          </div>
        </div>

        <!-- Pit Overall Custom Fields -->
        <div v-if="customFieldsStore.getActiveFields(pitStore.currentEventId || '', 'PIT', 'overall').length > 0" class="form-section">
          <h4 class="section-title">{{ t('pit_scout.drawer.sec_custom_overall') }}</h4>
          <DynamicFieldsRenderer
            :definitions="customFieldsStore.getActiveFields(pitStore.currentEventId || '', 'PIT', 'overall')"
            :all-definitions="allPitCustomDefinitions"
            :formula-context="pitFormulaContext"
            v-model="customFields"
          />
        </div>
      </div>

      <!-- 底部操作按钮 -->
      <div class="drawer-footer">
        <button type="button" class="btn-cancel" @click="requestClose">{{ t('pit_scout.drawer.btn_cancel') }}</button>
        <button type="button" class="btn-primary" @click="handleSave">{{ t('pit_scout.drawer.btn_save') }}</button>
      </div>
        </div>
        </motion.div>
      </motion.div>
    </MotionPresence>
  </Teleport>

  <!-- 全屏大图查看弹窗 -->
  <ImagePreviewModal
    ref="previewModalRef"
    v-model="isPreviewOpen"
    :images="photoPreviews.map((p) => p.url)"
    :initial-index="previewIndex"
    :zoom-id="`pit-${teamNumber ?? 'team'}-${previewIndex}`"
    :title="teamNumber ? t('pit_scout.drawer.photos_title', { teamNumber }) : t('pit_scout.drawer.photos_title_default')"
  />
</template>
