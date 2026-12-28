<script setup lang="ts">
import { ref, watch, onUnmounted, nextTick } from 'vue'
import jsQR from 'jsqr'
import { useToastStore } from '@/stores/toast'
import { useI18n } from 'vue-i18n'
import { hapticSuccess, hapticWarning, hapticLight } from '@/utils/haptics'
import { setPendingHostPin, clearPendingHostPin } from '@/stores/events'
import {
  clearPairedLanHost,
  isAndroidShell,
  isStrictRfc1918Ipv4,
  setPairedLanHost
} from '@/utils/androidBridge'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidModal from '@/components/common/LiquidModal.vue'
import { BLUR_CROSSFADE } from '@/utils/motion'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'scan', inviteCode: string, rawData?: string): void
}>()

const toastStore = useToastStore()
const { t } = useI18n()

const videoRef = ref<HTMLVideoElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const isScanning = ref(false)
const hasCamera = ref(true)
const cameraError = ref<string | null>(null)
const torchSupported = ref(false)
const torchOn = ref(false)

let mediaStream: MediaStream | null = null
let scanAnimId: number | null = null
let videoTrack: MediaStreamTrack | null = null
let decodeCanvas: HTMLCanvasElement | null = null
let lastDecodeMs = 0
let cameraSeq = 0
let isUnmounted = false

function extractInviteCode(raw: string): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  
  // 1. Try URL search params (?join=CODE or ?code=CODE) and optional host key pin (&hp=16hex)
  try {
    const url = new URL(trimmed, window.location.href)
    const joinParam = url.searchParams.get('join') || url.searchParams.get('code')
    const hpParam = url.searchParams.get('hp')
    const brokerParam = url.searchParams.get('b') || url.searchParams.get('broker')
    if (isAndroidShell() && (url.protocol === 'http:' || url.protocol === 'https:')) {
      if (isStrictRfc1918Ipv4(url.hostname)) {
        const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
        void setPairedLanHost({
          host: url.hostname,
          port,
          scheme: url.protocol === 'https:' ? 'https' : 'http'
        }).catch(() => {})
      } else if (
        brokerParam &&
        ['emqx', 'hivemq', 'mosquitto', 'fallback'].includes(brokerParam.trim().toLowerCase())
      ) {
        void clearPairedLanHost()
      }
    }
    if (brokerParam && typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('sp27-active-broker', brokerParam)
    }
    if (joinParam) {
      const code = joinParam.trim().toUpperCase()
      // Why: Explicitly overwrite or clear prior session pin when scanning a fresh QR code so
      // an old wrong `&hp=` never poisons a subsequent unpinned QR scan for the same room.
      if (hpParam && hpParam.trim()) setPendingHostPin(code, hpParam)
      else clearPendingHostPin(code)
      return code
    }

    // Also check hash param e.g. #/?join=CODE&hp=...
    if (url.hash.includes('join=')) {
      const hashQuery = url.hash.split('?')[1]
      if (hashQuery) {
        const hashParams = new URLSearchParams(hashQuery)
        const hashBroker = hashParams.get('b') || hashParams.get('broker')
        if (hashBroker && typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('sp27-active-broker', hashBroker)
        }
        const hashHp = hashParams.get('hp')
        const code = hashParams.get('join') || hashParams.get('code')
        if (code) {
          const cleanCode = code.trim().toUpperCase()
          if (hashHp && hashHp.trim()) setPendingHostPin(cleanCode, hashHp)
          else clearPendingHostPin(cleanCode)
          return cleanCode
        }
      }
    }
  } catch {}

  // 2. Direct query regex match: join=XXXXXXX or code=XXXXXXX
  const brokerMatch = trimmed.match(/[?&#](?:b|broker)=([a-zA-Z0-9_.:/-]+)/i)
  if (brokerMatch && brokerMatch[1] && typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem('sp27-active-broker', brokerMatch[1])
  }
  const hpMatch = trimmed.match(/[?&#]hp=([0-9a-f]{16})/i)
  const match = trimmed.match(/[?&#](?:join|code)=([a-zA-Z0-9_-]{4,10})/i)
  if (match && match[1]) {
    const cleanCode = match[1].toUpperCase()
    if (hpMatch && hpMatch[1]) setPendingHostPin(cleanCode, hpMatch[1])
    else clearPendingHostPin(cleanCode)
    return cleanCode
  }

  // 3. Raw short invite code (e.g. 6 alphanumeric chars like 2A9B8F)
  if (/^[a-zA-Z0-9]{4,10}$/.test(trimmed)) {
    const cleanCode = trimmed.toUpperCase()
    clearPendingHostPin(cleanCode)
    return cleanCode
  }

  return trimmed
}

async function startCamera() {
  cameraError.value = null
  hasCamera.value = true
  torchSupported.value = false
  torchOn.value = false

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    hasCamera.value = false
    cameraError.value = t('qr_scanner.camera_not_supported')
    return
  }

  const seq = ++cameraSeq
  try {
    // Request environment facing camera (back camera on mobile)
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    })

    // Guard against modal close/unmount/reopen while getUserMedia was pending so the hardware camera never leaks.
    if (seq !== cameraSeq || !props.modelValue || isUnmounted) {
      stream.getTracks().forEach((tr) => tr.stop())
      return
    }

    if (mediaStream && mediaStream !== stream) {
      mediaStream.getTracks().forEach((tr) => tr.stop())
    }
    mediaStream = stream
    const [track] = stream.getVideoTracks()
    videoTrack = track || null

    if (track) {
      // Check if torch/flashlight is supported
      try {
        const capabilities = (track as any).getCapabilities?.() || {}
        if (capabilities.torch) {
          torchSupported.value = true
        }
      } catch {}
    }

    await nextTick()
    if (seq !== cameraSeq || !props.modelValue || isUnmounted) {
      stopCamera()
      return
    }
    if (videoRef.value) {
      try {
        videoRef.value.srcObject = stream
      } catch {
        // In happy-dom / jsdom test environments, mock MediaStream might not pass strict type check
      }
      if (typeof videoRef.value.play === 'function') {
        await videoRef.value.play().catch(() => {})
      }
      if (seq !== cameraSeq || !props.modelValue || isUnmounted) {
        stopCamera()
        return
      }
      isScanning.value = true
      lastDecodeMs = 0
      startScanLoop()
    }
  } catch (err: any) {
    if (seq !== cameraSeq || isUnmounted) return
    console.warn('[QrScannerModal] Camera access error:', err)
    hasCamera.value = false
    cameraError.value = t('qr_scanner.camera_denied')
  }
}

function stopCamera() {
  cameraSeq++
  isScanning.value = false
  if (scanAnimId !== null) {
    cancelAnimationFrame(scanAnimId)
    scanAnimId = null
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop())
    mediaStream = null
  }
  videoTrack = null
  torchOn.value = false
}

async function toggleTorch() {
  if (!videoTrack || !torchSupported.value) return
  hapticLight()
  try {
    torchOn.value = !torchOn.value
    await (videoTrack as any).applyConstraints({
      advanced: [{ torch: torchOn.value }]
    })
  } catch (e) {
    console.warn('[QrScannerModal] Failed to toggle torch:', e)
  }
}

function startScanLoop() {
  if (!isScanning.value) return

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (now - lastDecodeMs >= 150) {
    const video = videoRef.value
    if (!decodeCanvas) {
      decodeCanvas = canvasRef.value || document.createElement('canvas')
    }
    const canvas = canvasRef.value || decodeCanvas
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    if (video && video.readyState >= video.HAVE_CURRENT_DATA && ctx) {
      const vw = video.videoWidth
      const vh = video.videoHeight
      if (vw > 0 && vh > 0) {
        lastDecodeMs = now
        // Keep canvas resolution balanced for fast decoding
        const maxDim = 640
        let cw = vw
        let ch = vh
        if (cw > maxDim || ch > maxDim) {
          if (cw > ch) {
            ch = Math.round((ch * maxDim) / cw)
            cw = maxDim
          } else {
            cw = Math.round((cw * maxDim) / ch)
            ch = maxDim
          }
        }

        if (canvas.width !== cw) canvas.width = cw
        if (canvas.height !== ch) canvas.height = ch
        ctx.drawImage(video, 0, 0, cw, ch)

        try {
          const imgData = ctx.getImageData(0, 0, cw, ch)
          const qr = jsQR(imgData.data, imgData.width, imgData.height, {
            inversionAttempts: 'dontInvert'
          })

          if (qr && qr.data) {
            handleDetectedCode(qr.data)
            return
          }
        } catch (scanErr) {
          console.warn('[QrScannerModal] Decoding error:', scanErr)
        }
      }
    }
  }

  scanAnimId = requestAnimationFrame(startScanLoop)
}

function handleDetectedCode(rawData: string) {
  const code = extractInviteCode(rawData)
  if (code) {
    hapticSuccess()
    toastStore.showToast(t('qr_scanner.scan_success'), 'success')
    stopCamera()
    emit('scan', code, rawData)
    emit('update:modelValue', false)
  } else {
    hapticWarning()
    toastStore.showToast(t('qr_scanner.no_code_found'), 'warning')
  }
}

async function onFileSelected(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return

  try {
    const img = new Image()
    const url = URL.createObjectURL(file)
    try {
      img.src = url
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
      })
    } finally {
      URL.revokeObjectURL(url)
    }

    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas 2D context unavailable')

    ctx.drawImage(img, 0, 0)
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const qr = jsQR(imgData.data, imgData.width, imgData.height)

    if (qr && qr.data) {
      handleDetectedCode(qr.data)
    } else {
      toastStore.showToast(t('qr_scanner.no_qr_found'), 'warning')
    }
  } catch (err: any) {
    console.error('[QrScannerModal] Image scan failed:', err)
    toastStore.showToast(t('qr_scanner.image_read_failed'), 'error')
  } finally {
    if (fileInputRef.value) fileInputRef.value.value = ''
  }
}

function close() {
  stopCamera()
  emit('update:modelValue', false)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      nextTick(() => {
        startCamera()
      })
    } else {
      stopCamera()
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  isUnmounted = true
  stopCamera()
  decodeCanvas = null
})
</script>

<template>
  <LiquidModal
    :open="modelValue"
    size="large"
    overlay-class="scanner-modal-backdrop"
    card-class="scanner-modal-dialog"
    max-width="400px"
    :z-index="1000"
    border-radius="18px"
    @close="close"
  >
        <!-- 头部 -->
        <div class="scanner-header" data-bloom-item>
          <div class="scanner-title-group">
            <span class="material-icons scanner-header-icon">qr_code_scanner</span>
            <h3>{{ t('qr_scanner.title') }}</h3>
          </div>
          <div class="scanner-header-actions">
            <button
              v-if="torchSupported"
              type="button"
              class="btn-torch"
              :class="{ 'is-active': torchOn }"
              @click="toggleTorch"
              :title="torchOn ? t('qr_scanner.torch_off') : t('qr_scanner.torch_on')"
            >
              <span class="material-icons">{{ torchOn ? 'flashlight_on' : 'flashlight_off' }}</span>
            </button>
            <button type="button" class="close-btn" @click="close" :aria-label="t('common.close')">
              <span class="material-icons">close</span>
            </button>
          </div>
        </div>

        <!-- 取景器主体 -->
        <div class="scanner-body" data-bloom-item>
          <MotionPresence mode="popLayout">
            <motion.div
              v-if="hasCamera"
              key="camera-view"
              :initial="BLUR_CROSSFADE.initial"
              :animate="BLUR_CROSSFADE.animate"
              :exit="BLUR_CROSSFADE.exit"
              :transition="BLUR_CROSSFADE.transition"
              class="viewfinder-container"
            >
              <video ref="videoRef" class="scanner-video" playsinline muted autoplay></video>

              <!-- 扫描框与激光线 -->
              <div class="scanner-overlay-frame">
                <div class="corner-border corner-tl"></div>
                <div class="corner-border corner-tr"></div>
                <div class="corner-border corner-bl"></div>
                <div class="corner-border corner-br"></div>
                <div class="laser-scan-line"></div>
              </div>

              <span class="scanner-instruction-pill">
                {{ t('qr_scanner.hint') }}
              </span>
            </motion.div>

            <!-- 摄像头权限被拒 / 不可用时的备选提示与相册上传 -->
            <motion.div
              v-else
              key="camera-denied"
              :initial="BLUR_CROSSFADE.initial"
              :animate="BLUR_CROSSFADE.animate"
              :exit="BLUR_CROSSFADE.exit"
              :transition="BLUR_CROSSFADE.transition"
              class="camera-denied-box"
            >
              <span class="material-icons error-camera-icon">videocam_off</span>
              <h4>{{ t('qr_scanner.camera_unavailable_title') }}</h4>
              <p>{{ cameraError }}</p>
              <button type="button" class="btn-primary-album" @click="fileInputRef?.click()">
                <span class="material-icons">photo_library</span>
                <span>{{ t('qr_scanner.upload_photo') }}</span>
              </button>
            </motion.div>
          </MotionPresence>
        </div>

        <!-- 底部相册图片选择 -->
        <div class="scanner-footer" data-bloom-item>
          <input
            ref="fileInputRef"
            type="file"
            accept="image/*"
            style="display: none;"
            @change="onFileSelected"
          />
          <button type="button" class="btn-upload-album" @click="fileInputRef?.click()">
            <span class="material-icons">photo_library</span>
            <span>{{ t('qr_scanner.upload_photo') }}</span>
          </button>
        </div>
  </LiquidModal>
</template>

<style scoped>
.scanner-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: color-mix(in srgb, var(--g-950) 88%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
}

.scanner-modal-dialog {
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-radius: 18px;
  width: 100%;
  max-width: 400px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-3);
  color: var(--foreground);
}

.scanner-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  background: var(--surface-recessed);
  border-bottom: 1px solid var(--border);
}

.scanner-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.scanner-header-icon {
  font-size: 22px;
  color: var(--primary);
}

.scanner-header h3 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 16px;
  font-weight: 700;
  color: var(--foreground);
  letter-spacing: -0.01em;
}

.scanner-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-torch {
  background: var(--surface-hover);
  border: 1px solid var(--border);
  border-radius: 8px;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-torch.is-active {
  background: var(--status-warning);
  color: var(--on-primary);
  border-color: var(--status-warning);
}

.btn-torch .material-icons {
  font-size: 18px;
}

.close-btn {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out);
}

.close-btn:hover {
  background: var(--surface-hover);
  color: var(--foreground);
}

.scanner-body {
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  max-height: 380px;
  background: var(--g-950);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.viewfinder-container {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.scanner-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 取景框与角标 */
.scanner-overlay-frame {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 220px;
  height: 220px;
  box-shadow: 0 0 0 9999px color-mix(in srgb, var(--g-950) 65%, transparent);
  border-radius: 16px;
  pointer-events: none;
}

.corner-border {
  position: absolute;
  width: 20px;
  height: 20px;
  border-color: var(--primary);
  border-style: solid;
}

.corner-tl {
  top: 0;
  left: 0;
  border-width: 3px 0 0 3px;
  border-top-left-radius: 12px;
}

.corner-tr {
  top: 0;
  right: 0;
  border-width: 3px 3px 0 0;
  border-top-right-radius: 12px;
}

.corner-bl {
  bottom: 0;
  left: 0;
  border-width: 0 0 3px 3px;
  border-bottom-left-radius: 12px;
}

.corner-br {
  bottom: 0;
  right: 0;
  border-width: 0 3px 3px 0;
  border-bottom-right-radius: 12px;
}

/* 激光扫描动画 (GPU transform-only) */
.laser-scan-line {
  position: absolute;
  top: 0;
  left: 4px;
  right: 4px;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--primary), transparent);
  animation: laserScan 2.4s var(--motion-ease-in-out) infinite alternate;
  will-change: transform, opacity;
}

@keyframes laserScan {
  0% {
    transform: translate3d(0, 8px, 0);
    opacity: 0.3;
  }
  50% {
    opacity: 1;
  }
  100% {
    transform: translate3d(0, 210px, 0);
    opacity: 0.3;
  }
}

.scanner-instruction-pill {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--foreground);
  padding: 6px 14px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: var(--shadow-2);
}

/* 摄像头不可用卡片 */
.camera-denied-box {
  padding: 32px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
}

.error-camera-icon {
  font-size: 48px;
  color: var(--status-warning);
}

.camera-denied-box h4 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 16px;
  font-weight: 700;
  color: var(--foreground);
}

.camera-denied-box p {
  margin: 0;
  font-size: 13px;
  color: var(--muted-foreground);
  line-height: 1.5;
}

.btn-primary-album {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--primary);
  color: var(--on-primary);
  border: none;
  border-radius: 10px;
  padding: 10px 18px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-primary-album:hover {
  background: var(--s-300);
}

.scanner-footer {
  padding: 12px 18px;
  background: var(--surface-recessed);
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: center;
}

.btn-upload-album {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--surface-hover);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px 16px;
  color: var(--foreground);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-upload-album:hover {
  background: var(--status-success-bg);
  color: var(--primary);
  border-color: var(--primary);
}

.btn-upload-album .material-icons {
  font-size: 17px;
  color: var(--primary);
}
</style>
