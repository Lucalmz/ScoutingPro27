import type { AiProviderProfile } from '@/types'

/** Selectable Live/Realtime model entry rendered in the voice settings drawer. */
export interface VoiceModelOption {
  id: string
  labelZh: string
  labelEn: string
}

/** Selectable preset voice/speaker entry for native audio synthesis. */
export interface VoiceSpeakerOption {
  id: string
  labelZh: string
  labelEn: string
}

/** Supported Gemini 4 Live reasoning effort tiers (`minimal` maps to ultra-fast default mode). */
export type GeminiLiveThinkingLevel = 'minimal' | 'low' | 'medium' | 'high'

/** Metadata for a Gemini Live thinking level option in the voice settings panel. */
export interface GeminiThinkingOption {
  id: GeminiLiveThinkingLevel
  labelZh: string
  labelEn: string
}

export type VoiceEngineKind = 'gemini-live' | 'openai-realtime' | 'turn-voice'
export type VoiceInputMode = 'vad' | 'ptt'

/** Resolved voice engine capabilities derived from the active AI provider profile. */
export interface VoiceCapability {
  tier: 'native-live' | 'turn-voice'
  engine: VoiceEngineKind
  defaultModel: string
  models: VoiceModelOption[]
  voices: VoiceSpeakerOption[]
  directSttSupported: boolean
  canForceOpenAiRealtime: boolean
}

/** Persisted user preferences for live voice calls and turn-based STT/TTS fallback. */
export interface VoicePreferences {
  /** Schema version used to migrate legacy default models (e.g. 3.8 -> 4) once without clobbering manual choices. */
  prefsVersion: number
  geminiModel: string
  geminiVoice: string
  geminiThinkingLevel: GeminiLiveThinkingLevel
  openaiModel: string
  openaiVoice: string
  inputMode: VoiceInputMode
  sttHelperProfileId: string
  autoSpeakTurnVoice: boolean
  forceOpenAiRealtimeByProfile: Record<string, boolean>
}

export const VOICE_PREFS_STORAGE_KEY = 'sp27_ai_voice_prefs'
export const VOICE_PREFS_VERSION = 3

/**
 * Gemini Live catalog ordered with `gemini-live-1` first as the GA default:
 * - `gemini-live-1`: GA production model (70+ languages, unified low-latency dialogue + thinkingLevel + contextUpdate).
 * - `gemini-live-duplex-1`: Native full-duplex audio-visual model via Live Interactions API (English-optimized).
 * - `gemini-4-live` and 3.8/3.1/2.5 entries retained for backwards compatibility.
 */
export const GEMINI_LIVE_MODELS: VoiceModelOption[] = [
  {
    id: 'gemini-live-1',
    labelZh: 'Gemini Live 1（GA 主力 · 70+ 语言 · 统一推理）',
    labelEn: 'Gemini Live 1 (GA Default · 70+ Langs · Unified)'
  },
  {
    id: 'gemini-live-duplex-1',
    labelZh: 'Gemini Live Duplex 1（全双工 · 边听边说 · 英文优先）',
    labelEn: 'Gemini Live Duplex 1 (Full-Duplex · Simultaneous · English)'
  },
  {
    id: 'gemini-4-live',
    labelZh: 'Gemini 4 Live（前代统一主力 · 兼容）',
    labelEn: 'Gemini 4 Live (Previous Unified)'
  },
  {
    id: 'gemini-3.8-live',
    labelZh: 'Gemini 3.8 Live（兼容）',
    labelEn: 'Gemini 3.8 Live (Legacy 3.8)'
  },
  {
    id: 'gemini-3.8-live-extended-thinking',
    labelZh: 'Gemini 3.8 Live 深度思考（兼容）',
    labelEn: 'Gemini 3.8 Live Extended Thinking (Legacy 3.8)'
  },
  {
    id: 'gemini-3.1-flash-live-preview',
    labelZh: 'Gemini 3.1 Flash Live Preview（旧版）',
    labelEn: 'Gemini 3.1 Flash Live Preview (Legacy)'
  },
  {
    id: 'gemini-2.5-flash-native-audio-preview-12-2025',
    labelZh: 'Gemini 2.5 Flash Native Audio（旧版）',
    labelEn: 'Gemini 2.5 Flash Native Audio (Legacy)'
  }
]

/** Configurable reasoning depth choices for Gemini 4 Live (and non-minimal levels on 3.8 Extended Thinking). */
export const GEMINI_LIVE_THINKING_LEVELS: GeminiThinkingOption[] = [
  {
    id: 'minimal',
    labelZh: '极速默认 (~0.39s 首音响应)',
    labelEn: 'Minimal (Fast Default · ~0.39s)'
  },
  {
    id: 'low',
    labelZh: 'Low · 轻量后台推演',
    labelEn: 'Low · Light Reasoning'
  },
  {
    id: 'medium',
    labelZh: 'Medium · 均衡后台推演',
    labelEn: 'Medium · Balanced Reasoning'
  },
  {
    id: 'high',
    labelZh: 'High · 深度多步推理',
    labelEn: 'High · Deep Multi-Step Reasoning'
  }
]

/** Curated HD preset voices supported across Gemini Live 1, Duplex 1, 4 Live, and 3.8 Live. */
export const GEMINI_VOICES: VoiceSpeakerOption[] = [
  { id: 'Kore', labelZh: 'Kore · 清晰稳重', labelEn: 'Kore · Firm' },
  { id: 'Fola', labelZh: 'Fola · 自然松弛 (Duplex 推荐)', labelEn: 'Fola · Natural Conversational (Duplex)' },
  { id: 'Puck', labelZh: 'Puck · 轻快活力', labelEn: 'Puck · Upbeat' },
  { id: 'Zephyr', labelZh: 'Zephyr · 明亮自然', labelEn: 'Zephyr · Bright' },
  { id: 'Aoede', labelZh: 'Aoede · 温和流畅', labelEn: 'Aoede · Breezy' },
  { id: 'Charon', labelZh: 'Charon · 沉稳低音', labelEn: 'Charon · Informative' },
  { id: 'Fenrir', labelZh: 'Fenrir · 干练果断', labelEn: 'Fenrir · Excitable' },
  { id: 'Orus', labelZh: 'Orus · 沉稳果断', labelEn: 'Orus · Firm Deep' },
  { id: 'Umbriel', labelZh: 'Umbriel · 从容舒缓', labelEn: 'Umbriel · Easy-going' },
  { id: 'Erinome', labelZh: 'Erinome · 清澈明晰', labelEn: 'Erinome · Clear' },
  { id: 'Laomedeia', labelZh: 'Laomedeia · 明快积极', labelEn: 'Laomedeia · Upbeat Warm' }
]

export const OPENAI_REALTIME_MODELS: VoiceModelOption[] = [
  {
    id: 'gpt-realtime',
    labelZh: 'GPT Realtime（GA 主力）',
    labelEn: 'GPT Realtime (GA)'
  },
  {
    id: 'gpt-realtime-mini',
    labelZh: 'GPT Realtime Mini（轻量高速）',
    labelEn: 'GPT Realtime Mini'
  },
  {
    id: 'gpt-4o-realtime-preview',
    labelZh: 'GPT-4o Realtime Preview',
    labelEn: 'GPT-4o Realtime Preview'
  }
]

export const OPENAI_VOICES: VoiceSpeakerOption[] = [
  { id: 'alloy', labelZh: 'Alloy · 均衡中性', labelEn: 'Alloy · Balanced' },
  { id: 'ash', labelZh: 'Ash · 干练沉稳', labelEn: 'Ash · Crisp' },
  { id: 'ballad', labelZh: 'Ballad · 细腻叙述', labelEn: 'Ballad · Expressive' },
  { id: 'coral', labelZh: 'Coral · 清晰亲和', labelEn: 'Coral · Warm' },
  { id: 'echo', labelZh: 'Echo · 稳健男声', labelEn: 'Echo · Resonant' },
  { id: 'sage', labelZh: 'Sage · 冷静理性', labelEn: 'Sage · Calm' },
  { id: 'shimmer', labelZh: 'Shimmer · 清亮活泼', labelEn: 'Shimmer · Bright' },
  { id: 'verse', labelZh: 'Verse · 自然流畅', labelEn: 'Verse · Versatile' }
]

/** Returns true if a model ID targets Gemini's WebSocket `BidiGenerateContent` Live API. */
export function isGeminiLiveModel(modelName?: string | null): boolean {
  if (!modelName) return false
  return /(live|native-audio)/i.test(modelName.trim())
}

/**
 * Identifies full-duplex Gemini Live models (`gemini-live-duplex-1`) that connect via the
 * Live Interactions API (`/v1beta/interactions/live`) for simultaneous listening and speaking.
 */
export function isGeminiDuplexModel(modelName?: string | null): boolean {
  if (!modelName) return false
  const clean = modelName.trim().replace(/^models\//i, '')
  return /duplex/i.test(clean)
}

/**
 * Identifies Gemini 4+ Live models (e.g. `gemini-4-live`) for backwards compatibility.
 */
export function isGemini4LiveModel(modelName?: string | null): boolean {
  if (!modelName) return false
  const clean = modelName.trim().replace(/^models\//i, '')
  return isGeminiLiveModel(clean) && /^gemini-([4-9]|[1-9]\d+)(?:[.-]|$)/i.test(clean)
}

/**
 * Identifies unified `BidiGenerateContent` Gemini Live models (`gemini-live-1+` and `gemini-4-live+`)
 * supporting configurable `thinkingLevel` and mid-session `contextUpdate` refreshes.
 */
export function isGeminiUnifiedLiveModel(modelName?: string | null): boolean {
  if (!modelName) return false
  const clean = modelName.trim().replace(/^models\//i, '')
  if (isGeminiDuplexModel(clean)) return false
  return /^gemini-live-([1-9]\d*)(?:[.-]|$)/i.test(clean) || isGemini4LiveModel(clean)
}

/**
 * Returns true if the selected Gemini Live model accepts `thinkingLevel` configuration
 * (`gemini-live-1` / `gemini-4-live` support minimal/low/medium/high; Duplex 1 and 3.8 Extended Thinking support low/medium/high).
 */
export function supportsGeminiThinkingLevel(modelName?: string | null): boolean {
  if (!modelName) return false
  return (
    isGeminiUnifiedLiveModel(modelName) ||
    isGeminiDuplexModel(modelName) ||
    /extended-thinking/i.test(modelName.trim())
  )
}

/** Returns true if the Gemini Live model supports mid-session `contextUpdate` system instruction refreshes. */
export function supportsGeminiContextUpdate(modelName?: string | null): boolean {
  if (!modelName) return false
  return isGeminiUnifiedLiveModel(modelName)
}

/** Normalizes persisted or user-selected thinking level strings to a valid enum value. */
export function normalizeGeminiThinkingLevel(raw?: unknown): GeminiLiveThinkingLevel {
  if (typeof raw !== 'string') return 'minimal'
  const lower = raw.trim().toLowerCase()
  if (lower === 'low' || lower === 'medium' || lower === 'high' || lower === 'minimal') {
    return lower
  }
  return 'minimal'
}

export function isOpenAiRealtimeModel(modelName?: string | null): boolean {
  if (!modelName) return false
  return /realtime/i.test(modelName.trim())
}

/** Checks whether a profile can directly transcribe audio via `/api/ai/audio/transcribe`. */
export function isDirectSttCapableProfile(profile?: AiProviderProfile | null): boolean {
  if (!profile) return false
  if (profile.protocol === 'GEMINI') return true
  if (profile.protocol !== 'OPENAI') return false
  const url = (profile.baseUrl || '').toLowerCase()
  const preset = (profile.presetId || '').toLowerCase()
  return (
    !url ||
    url.includes('api.openai.com') ||
    preset === 'openai' ||
    preset === 'groq' ||
    url.includes('groq.com') ||
    preset === 'siliconflow' ||
    url.includes('siliconflow')
  )
}

/**
 * Determines whether the active profile supports native full-duplex streaming (`gemini-live` / `openai-realtime`)
 * or falls back to turn-based STT -> chat SSE -> browser TTS (`turn-voice`).
 */
export function resolveVoiceCapability(
  profile: AiProviderProfile | null,
  forceOpenAiRealtime = false
): VoiceCapability {
  if (!profile) {
    return {
      tier: 'turn-voice',
      engine: 'turn-voice',
      defaultModel: '',
      models: [],
      voices: [],
      directSttSupported: false,
      canForceOpenAiRealtime: false
    }
  }

  if (profile.protocol === 'GEMINI') {
    const defaultModel = isGeminiLiveModel(profile.modelName)
      ? profile.modelName.trim()
      : GEMINI_LIVE_MODELS[0]!.id
    return {
      tier: 'native-live',
      engine: 'gemini-live',
      defaultModel,
      models: GEMINI_LIVE_MODELS,
      voices: GEMINI_VOICES,
      directSttSupported: true,
      canForceOpenAiRealtime: false
    }
  }

  if (profile.protocol === 'OPENAI') {
    const url = (profile.baseUrl || '').toLowerCase()
    const preset = (profile.presetId || '').toLowerCase()
    const isOfficialOpenAi = !url || url.includes('api.openai.com') || preset === 'openai'
    const hasRealtimeModel = isOpenAiRealtimeModel(profile.modelName)
    const useRealtime = isOfficialOpenAi || hasRealtimeModel || forceOpenAiRealtime
    const directStt = isDirectSttCapableProfile(profile)

    if (useRealtime) {
      return {
        tier: 'native-live',
        engine: 'openai-realtime',
        defaultModel: hasRealtimeModel ? profile.modelName.trim() : OPENAI_REALTIME_MODELS[0]!.id,
        models: OPENAI_REALTIME_MODELS,
        voices: OPENAI_VOICES,
        directSttSupported: true,
        canForceOpenAiRealtime: !isOfficialOpenAi && !hasRealtimeModel
      }
    }

    return {
      tier: 'turn-voice',
      engine: 'turn-voice',
      defaultModel: profile.modelName || '',
      models: OPENAI_REALTIME_MODELS,
      voices: OPENAI_VOICES,
      directSttSupported: directStt,
      canForceOpenAiRealtime: true
    }
  }

  return {
    tier: 'turn-voice',
    engine: 'turn-voice',
    defaultModel: profile.modelName || '',
    models: [],
    voices: [],
    directSttSupported: false,
    canForceOpenAiRealtime: false
  }
}

/**
 * Ranks available AI profiles by suitability for turn-based speech-to-text helper fallback
 * (preferring Gemini native multimodal audio, OpenAI/Groq/SiliconFlow Whisper, and active profiles).
 */
export function findBestSttHelperProfiles(profiles: AiProviderProfile[]): AiProviderProfile[] {
  const scoreProfile = (p: AiProviderProfile): number => {
    if (p.protocol === 'ANTHROPIC') return -1
    const url = (p.baseUrl || '').toLowerCase()
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(url)
    if (!p.hasApiKey && !isLoopback) return -1

    let score = 0
    if (p.protocol === 'GEMINI') {
      score = 100
    } else if (p.protocol === 'OPENAI') {
      if (!url || url.includes('api.openai.com') || p.presetId === 'openai') score = 90
      else if (p.presetId === 'groq' || url.includes('groq.com')) score = 85
      else if (p.presetId === 'siliconflow' || url.includes('siliconflow')) score = 80
      else if (p.hasApiKey) score = 40
      else score = 10
    }
    if (p.isActive) score += 5
    return score
  }

  return profiles
    .map(profile => ({ profile, score: scoreProfile(profile) }))
    .filter(item => item.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(item => item.profile)
}

/** Strips Markdown syntax and `#team` hashes so browser TTS reads tactical briefings naturally. */
export function stripMarkdownForSpeech(raw: string): string {
  if (!raw) return ''
  let text = raw
  // Remove fenced code blocks completely so TTS does not read syntax punctuation
  text = text.replace(/```[\s\S]*?```/g, ' ')
  // Replace inline code with inner text
  text = text.replace(/`([^`]+)`/g, '$1')
  // Convert markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  // Strip images ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
  // Remove Markdown table divider rows like ---|---|---
  text = text.replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/gm, ' ')
  // Replace table pipes with brief comma/space pauses
  text = text.replace(/\|/g, '，')
  // Strip heading hashes, blockquotes, and list bullets at line start
  text = text.replace(/^\s{0,3}(?:#{1,6}|>+)\s*/gm, '')
  text = text.replace(/^\s*[-*+]\s+/gm, '')
  text = text.replace(/^\s*\d+\.\s+/gm, '')
  // Remove bold/italic/strikethrough markers
  text = text.replace(/(\*\*\*|___|\*\*|__|~~|\*|_)/g, '')
  // Make team chips sound natural when spoken: `#27570` -> `27570`
  text = text.replace(/#(\d{1,6})\b/g, '$1')
  // Collapse whitespace
  text = text.replace(/\s+/g, ' ').trim()
  return text
}

/** Returns factory-default voice preferences anchored on `gemini-live-1` and `minimal` fast mode. */
export function defaultVoicePrefs(): VoicePreferences {
  return {
    prefsVersion: VOICE_PREFS_VERSION,
    geminiModel: GEMINI_LIVE_MODELS[0]!.id,
    geminiVoice: GEMINI_VOICES[0]!.id,
    geminiThinkingLevel: 'minimal',
    openaiModel: OPENAI_REALTIME_MODELS[0]!.id,
    openaiVoice: OPENAI_VOICES[0]!.id,
    inputMode: 'vad',
    sttHelperProfileId: '',
    autoSpeakTurnVoice: true,
    forceOpenAiRealtimeByProfile: {}
  }
}

/**
 * Loads voice preferences from `localStorage`, performing a one-time migration from
 * legacy default models (`gemini-3.8-live`, `gemini-4-live`) to `gemini-live-1` while respecting explicit v3+ choices.
 */
export function loadVoicePrefs(): VoicePreferences {
  const defaults = defaultVoicePrefs()
  if (typeof localStorage === 'undefined') return defaults
  try {
    const raw = localStorage.getItem(VOICE_PREFS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return defaults

    const savedVersion = typeof parsed.prefsVersion === 'number' ? parsed.prefsVersion : 1
    let geminiModel =
      typeof parsed.geminiModel === 'string' && parsed.geminiModel.trim()
        ? parsed.geminiModel.trim()
        : defaults.geminiModel

    // Upgrade legacy implicit 3.8 / 4 defaults once to Gemini Live 1; explicit selections under v3+ stay untouched.
    if (savedVersion < VOICE_PREFS_VERSION && (geminiModel === 'gemini-3.8-live' || geminiModel === 'gemini-4-live')) {
      geminiModel = defaults.geminiModel
    }

    return {
      prefsVersion: VOICE_PREFS_VERSION,
      geminiModel,
      geminiVoice: typeof parsed.geminiVoice === 'string' && parsed.geminiVoice.trim() ? parsed.geminiVoice : defaults.geminiVoice,
      geminiThinkingLevel: normalizeGeminiThinkingLevel(parsed.geminiThinkingLevel),
      openaiModel: typeof parsed.openaiModel === 'string' && parsed.openaiModel.trim() ? parsed.openaiModel : defaults.openaiModel,
      openaiVoice: typeof parsed.openaiVoice === 'string' && parsed.openaiVoice.trim() ? parsed.openaiVoice : defaults.openaiVoice,
      inputMode: parsed.inputMode === 'ptt' ? 'ptt' : 'vad',
      sttHelperProfileId: typeof parsed.sttHelperProfileId === 'string' ? parsed.sttHelperProfileId : '',
      autoSpeakTurnVoice: parsed.autoSpeakTurnVoice !== false,
      forceOpenAiRealtimeByProfile:
        parsed.forceOpenAiRealtimeByProfile && typeof parsed.forceOpenAiRealtimeByProfile === 'object'
          ? parsed.forceOpenAiRealtimeByProfile
          : {}
    }
  } catch {
    return defaults
  }
}

/** Persists voice preferences with the current `VOICE_PREFS_VERSION` tag. */
export function saveVoicePrefs(prefs: VoicePreferences): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      VOICE_PREFS_STORAGE_KEY,
      JSON.stringify({ ...prefs, prefsVersion: VOICE_PREFS_VERSION })
    )
  } catch {
    // Ignore storage quota errors
  }
}
