import { useId, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { EcosystemIconKey, EcosystemStackItem, PortalLocale } from '@/types/portal';

const VERIFIED_ECOSYSTEM_STACK: readonly EcosystemStackItem[] = [
  {
    id: 'vue3',
    name: 'Vue 3.5 + Pinia 4 + motion-v',
    category: { zh: '同源前端', en: 'Unified UI' },
    detail: { zh: '液体微交互 (>=200ms)', en: 'Liquid UI (>=200ms floor)' },
    iconKey: 'vue',
  },
  {
    id: 'ts6',
    name: 'TypeScript 6',
    category: { zh: '双端同构', en: 'Strict Types' },
    detail: { zh: 'AST 公式双端一致性', en: 'Isomorphic AST parity' },
    iconKey: 'typescript',
  },
  {
    id: 'vite-pwa',
    name: 'Vite 8 + Workbox',
    category: { zh: '离线 PWA', en: 'Offline PWA' },
    detail: { zh: '148 项静态资源预缓存', en: '148 precached assets' },
    iconKey: 'vite',
  },
  {
    id: 'java21',
    name: 'Java 21 LTS',
    category: { zh: '主机内核', en: 'Desktop Host' },
    detail: { zh: '单进程服务端运行时', en: 'Single-process runtime' },
    iconKey: 'java',
  },
  {
    id: 'javalin7',
    name: 'Javalin 7.3',
    category: { zh: '内嵌网关', en: 'Embedded API' },
    detail: { zh: 'Loopback + 局域网桥接', en: 'Loopback + LAN bridge' },
    iconKey: 'javalin',
  },
  {
    id: 'jcef152',
    name: 'JCEF Chromium 152',
    category: { zh: '桌面壳', en: 'Desktop Shell' },
    detail: { zh: '物理网卡直绑 ICE', en: 'Physical NIC ICE bind' },
    iconKey: 'jcef',
  },
  {
    id: 'h2-flyway',
    name: 'H2 2.6 + Flyway 13',
    category: { zh: '嵌入式库', en: 'Embedded DB' },
    detail: { zh: 'V1–V11 脏行增量投影', en: 'V1–V11 dirty-row projection' },
    iconKey: 'h2',
  },
  {
    id: 'tinybase',
    name: 'TinyBase 10.1',
    category: { zh: 'CRDT 状态', en: 'CRDT Store' },
    detail: { zh: '10 表单元格级合并', en: '10-table cell-level merge' },
    iconKey: 'tinybase',
  },
  {
    id: 'prometheus-sync',
    name: 'prometheus-sync 0.3.1',
    category: { zh: '同步内核', en: 'Sync Kernel' },
    detail: { zh: '3-RTT 晶振 · &hp= 验签钉扎', en: '3-RTT HLC · &hp= key pin' },
    iconKey: 'sync',
  },
  {
    id: 'webrtc',
    name: 'WebRTC P2P',
    category: { zh: '加密通道', en: 'P2P Mesh' },
    detail: { zh: '50000-50009/UDP UPnP · JCEF 50000-50099', en: '50000-50009/UDP UPnP · JCEF 50000-50099' },
    iconKey: 'webrtc',
  },
  {
    id: 'mqtt-wss',
    name: 'MQTT over WSS',
    category: { zh: '双栈信令', en: 'Signaling' },
    detail: { zh: '多 Broker 保留纪元信标', en: 'Multi-broker epoch beacon' },
    iconKey: 'mqtt',
  },
  {
    id: 'threejs',
    name: 'Three.js + Draco · Meshopt',
    category: { zh: 'Pit Hub 3D', en: 'Pit Hub 3D' },
    detail: { zh: '3MF/GLB/FBX 机构运动学', en: '3MF/GLB/FBX kinematics' },
    iconKey: 'three',
  },
  {
    id: 'ecdsa',
    name: 'Web Crypto P-256',
    category: { zh: '零信任签名', en: 'Zero-Trust' },
    detail: { zh: '4 位 SAS + AES-256-GCM', en: '4-digit SAS + AES-GCM' },
    iconKey: 'crypto',
  },
  {
    id: 'ftc-api',
    name: 'FTC Events API v2.0',
    category: { zh: '官方数据源', en: 'Official Feed' },
    detail: { zh: 'Rule A215 + 淘汰赛同步', en: 'Rule A215 + Playoff sync' },
    iconKey: 'ftc',
  },
  {
    id: 'ai-profiles',
    name: 'Gemini · OpenAI Realtime · Claude · DeepSeek · Ollama',
    category: { zh: 'AI 副驾驶', en: 'AI Copilot' },
    detail: { zh: 'Ask / Turbo / 实时语音', en: 'Ask / Turbo / Live Voice' },
    iconKey: 'ai',
  },
  {
    id: 'qa-suite',
    name: 'Vitest 5 · JUnit 6 · Puppeteer',
    category: { zh: '质量门禁', en: 'QA Gate' },
    detail: { zh: '1,408 单测 + 11 E2E', en: '1,408 unit + 11 E2E' },
    iconKey: 'qa',
  },
] as const;

function MonochromeGlyph({ iconKey }: { readonly iconKey: EcosystemIconKey }) {
  switch (iconKey) {
    case 'java':
    case 'javalin':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.25" />
          <path d="M5.5 8h5M8 5.5v5" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      );
    case 'jcef':
    case 'vue':
    case 'vite':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <polygon points="8,2 14,5.5 14,10.5 8,14 2,10.5 2,5.5" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </svg>
      );
    case 'h2':
    case 'tinybase':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <ellipse cx="8" cy="4.5" rx="5" ry="2" stroke="currentColor" strokeWidth="1.25" />
          <path d="M3 4.5v7c0 1.1 2.24 2 5 2s5-.9 5-2v-7" stroke="currentColor" strokeWidth="1.25" />
          <path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      );
    case 'webrtc':
    case 'mqtt':
    case 'sync':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <circle cx="4" cy="8" r="1.75" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="12" cy="4" r="1.75" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="12" cy="12" r="1.75" stroke="currentColor" strokeWidth="1.25" />
          <path d="M5.6 7.2L10.4 4.8M5.6 8.8L10.4 11.2" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case 'three':
    case 'ftc':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path d="M8 1.8L13.5 5v6L8 14.2 2.5 11V5L8 1.8z" stroke="currentColor" strokeWidth="1.25" />
          <path d="M8 8v6.2M8 8l5.5-3M8 8L2.5 5" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      );
    case 'ai':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path d="M8 1.8L9.6 6.4L14.2 8L9.6 9.6L8 14.2L6.4 9.6L1.8 8L6.4 6.4L8 1.8Z" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case 'qa':
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.25" />
          <path d="M5.6 8.2l1.6 1.6 3.3-3.6" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      );
    case 'crypto':
    case 'typescript':
    default:
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path d="M8 2L13 4.2v3.6c0 3.1-2.1 5.3-5 6.2-2.9-.9-5-3.1-5-6.2V4.2L8 2z" stroke="currentColor" strokeWidth="1.25" />
          <path d="M6 8l1.4 1.4L10.2 6.6" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      );
  }
}

export interface EcosystemMarqueeProps {
  readonly locale: PortalLocale;
}

/**
 * Monochrome bleached ecosystem stack strip with WCAG 2.2.2 Pause/Play control.
 */
export function EcosystemMarquee({ locale }: EcosystemMarqueeProps) {
  const [paused, setPaused] = useState(false);
  const trackId = useId();

  const toggleLabel = paused
    ? locale === 'zh'
      ? '播放技术栈滚动'
      : 'Play stack ticker'
    : locale === 'zh'
      ? '暂停技术栈滚动'
      : 'Pause stack ticker';

  return (
    <div className="relative w-full pt-4 pb-6">
      <div className="edge-fading-hairline w-full mb-5" aria-hidden="true" />

      <div className="px-4 sm:px-8 lg:px-12 flex items-center justify-between gap-4 mb-4">
        <p className="inline-flex items-center gap-2 text-[12px] font-mono tracking-[0.04em] text-[var(--text-secondary)] m-0">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)] shrink-0" aria-hidden="true" />
          <span>
            {locale === 'zh'
              ? '真实生产技术栈 · 零云端后端运维成本'
              : 'Verified production stack · Zero cloud backend'}
          </span>
        </p>

        <button
          type="button"
          onClick={() => setPaused((prev) => !prev)}
          aria-controls={trackId}
          aria-label={toggleLabel}
          className="inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md border border-[var(--sp-border)] bg-[var(--card)] text-[12px] font-mono text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)] transition-[color,border-color] duration-[220ms] ease-out cursor-pointer"
        >
          {paused ? <Play className="h-3 w-3" aria-hidden="true" /> : <Pause className="h-3 w-3" aria-hidden="true" />}
          <span>{paused ? (locale === 'zh' ? '继续' : 'Play') : locale === 'zh' ? '暂停' : 'Pause'}</span>
        </button>
      </div>

      <div className="logo-marquee-viewport overflow-hidden px-4 sm:px-8 lg:px-12">
        <ul
          id={trackId}
          className={`logo-marquee-track list-none m-0 p-0 items-center ${paused ? 'is-paused' : ''}`}
        >
          {VERIFIED_ECOSYSTEM_STACK.map((item) => (
            <li key={item.id} className="shrink-0 pr-6 sm:pr-8">
              <div className="logo-marquee-item inline-flex items-center gap-2.5 px-3.5 py-2 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)]/90 text-[var(--foreground)] shadow-[inset_0_1px_0_var(--specular-highlight)]">
                <span className="logo-marquee-icon-bleach inline-flex items-center text-black">
                  <MonochromeGlyph iconKey={item.iconKey} />
                </span>
                <span className="text-[13px] font-medium tracking-[-0.01em] whitespace-nowrap">{item.name}</span>
                <span className="text-[11px] font-mono text-[var(--muted-foreground)] whitespace-nowrap border-l border-[var(--sp-border)] pl-2">
                  {locale === 'zh' ? item.category.zh : item.category.en}
                </span>
              </div>
            </li>
          ))}

          {/* Duplicate items solely for seamless CSS translateX(-50%) loop */}
          {VERIFIED_ECOSYSTEM_STACK.map((item) => (
            <li key={`${item.id}-clone`} aria-hidden="true" className="logo-marquee-clone shrink-0 pr-6 sm:pr-8">
              <div className="logo-marquee-item inline-flex items-center gap-2.5 px-3.5 py-2 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)]/90 text-[var(--foreground)] shadow-[inset_0_1px_0_var(--specular-highlight)]">
                <span className="logo-marquee-icon-bleach inline-flex items-center text-black">
                  <MonochromeGlyph iconKey={item.iconKey} />
                </span>
                <span className="text-[13px] font-medium tracking-[-0.01em] whitespace-nowrap">{item.name}</span>
                <span className="text-[11px] font-mono text-[var(--muted-foreground)] whitespace-nowrap border-l border-[var(--sp-border)] pl-2">
                  {locale === 'zh' ? item.category.zh : item.category.en}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
