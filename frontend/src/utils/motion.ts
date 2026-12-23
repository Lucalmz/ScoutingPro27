/**
 * Centralized Motion Design Presets for ScoutingPro 27
 *
 * Design Rationale:
 * - Follows Apple WWDC "Designing Fluid Interfaces" + Emil Kowalski's motion engineering bar:
 *   interruptible physics springs for interactive surfaces, crisp ease-out curves for CSS/WAAPI,
 *   and GPU compositor-only properties (transform, opacity, clip-path, subtle blur < 20px).
 * - Critically damped springs (bounce: 0) are the default for drawers, modals, and sheets so
 *   telemetry UI never feels bouncy or distracting; tiny bounce (0.06–0.08) is reserved for
 *   tactile layoutId pill glides and compact popovers.
 */
export const MIN_MOTION_MS = 200
export const MIN_MOTION_S = 0.2

export const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]
export const EASE_IN_OUT: [number, number, number, number] = [0.77, 0, 0.175, 1]
export const EASE_DRAWER: [number, number, number, number] = [0.32, 0.72, 0, 1]
export const EASE_LIQUID: [number, number, number, number] = [0.65, 0, 0.35, 1]
export const EASE_LIQUID_LEAD: [number, number, number, number] = [0.2, 0.9, 0.1, 1]
export const EASE_BLOOM: [number, number, number, number] = [0.16, 1, 0.3, 1]

// Why: Keep WAAPI spring physics aligned with CSS `--motion-ease-spring-card` / `--motion-ease-spring-smooth`.
export const SPRING_LINEAR_CARD =
  'linear(0, 0.0399, 0.1394, 0.2725, 0.4188, 0.5632, 0.6953, 0.8092, 0.9019, 0.9731, 1.0241, 1.0574, 1.0761, 1.0832, 1.0818, 1.0748, 1.0643, 1.0522, 1.04, 1.0286, 1.0186, 1.0103, 1.0038, 0.9991, 1)'
export const SPRING_LINEAR_SMOOTH =
  'linear(0, 0.0388, 0.1328, 0.2549, 0.3859, 0.5131, 0.6288, 0.7288, 0.8116, 0.8777, 0.9283, 0.9655, 0.9915, 1.0086, 1.0188, 1.0239, 1.0254, 1.0245, 1.0222, 1.0191, 1.0158, 1.0125, 1.0096, 1.007, 1)'

/** Tactile layoutId pills, segmented indicators, popovers, and chips */
export const SPRING_SNAPPY = {
  type: 'spring' as const,
  visualDuration: 0.24,
  bounce: 0.14
}

/** Organic droplet glide for primary tab highlights, mode pills, and mobile indicators */
export const SPRING_LIQUID = {
  type: 'spring' as const,
  visualDuration: 0.62,
  bounce: 0.14
}

export const LIQUID_MS = {
  tab: 540,
  tabContentDelay: 60,
  split: 700,
  modal: 700,
  modalSmall: 520,
  sheet: 640,
  disclosure: 480,
  disclosureExit: 340,
  popover: 480,
  popoverExit: 340,
  exit: 340,
  stagger: 55,
  listStagger: 40,
  listStaggerMax: 8
} as const

/** Smooth settle with restrained bounce for drawers and bottom sheets (AGENTS.md <= 0.04) */
export const SPRING_CRISP = {
  type: 'spring' as const,
  visualDuration: 0.62,
  bounce: 0.04
}

/** Smooth spring settle for route and tab page stages (AGENTS.md <= 0.04) */
export const SPRING_PAGE = {
  type: 'spring' as const,
  visualDuration: 0.6,
  bounce: 0.04
}

/**
 * Larger container morphs, expanded dock, thread sidebar, and list layout reflows.
 * Why: Dock 展开、侧栏与列表回流属于页面/抽屉级表面，按 AGENTS.md 需控制在 bounce <= 0.04；
 * 原 0.12 会在大面积容器上产生明显来回晃动。
 */
export const SPRING_GENTLE = {
  type: 'spring' as const,
  visualDuration: 0.68,
  bounce: 0.04
}

/** Tactile spring pop for adding/removing team tags (starts from 0.78 rather than zero scale) */
export const TAG_CHIP_MOTION = {
  initial: { opacity: 0, scale: 0.78, y: 2 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.72, y: -1 },
  transition: SPRING_SNAPPY
}

/** Tactile zero-blur crossfade for view/tab/state swaps (pure compositor transform + opacity) */
export const BLUR_CROSSFADE = {
  initial: { opacity: 0, y: 5, scale: 0.992 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.994 },
  transition: { duration: 0.2, ease: EASE_OUT }
}

export const MODAL_BACKDROP = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: 0.48, ease: EASE_OUT }
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.34, ease: EASE_LIQUID }
  },
  transition: { duration: 0.48, ease: EASE_OUT }
}

export const MODAL_CARD = {
  initial: false as const,
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.94, transition: { duration: 0.34, ease: EASE_LIQUID } },
  transition: { type: 'spring' as const, visualDuration: 0.64, bounce: 0.12 }
}

export type LiquidPopoverAnchor =
  | 'top-left'
  | 'top-right'
  | 'top-center'
  | 'bottom-left'
  | 'bottom-right'
  | 'bottom-center'

const LIQUID_POPOVER_SEEDS: Record<
  LiquidPopoverAnchor,
  {
    seedClip: string
    seedY: number
  }
> = {
  'top-left': {
    seedClip: 'inset(0% 70% 78% 0% round 14px)',
    seedY: -6
  },
  'top-right': {
    seedClip: 'inset(0% 0% 78% 70% round 14px)',
    seedY: -6
  },
  'top-center': {
    seedClip: 'inset(0% 35% 78% 35% round 14px)',
    seedY: -6
  },
  'bottom-left': {
    seedClip: 'inset(78% 70% 0% 0% round 14px)',
    seedY: 6
  },
  'bottom-right': {
    seedClip: 'inset(78% 0% 0% 70% round 14px)',
    seedY: 6
  },
  'bottom-center': {
    seedClip: 'inset(78% 35% 0% 35% round 14px)',
    seedY: 6
  }
}

// Why: 负 inset 扩展裁切区，静止时不裁掉浮层阴影；与种子同模板（4 个百分比 + px 圆角），motion-v 才能插值
const POPOVER_OPEN_CLIP = 'inset(-20% -20% -20% -20% round 24px)'

/**
 * Trigger-anchored liquid droplet popover preset (aligned with shared Inbox-style bloom curve).
 * Why: Uses uniform scale + EASE_BLOOM + smooth 14px capsule seed clip-path without text
 * distortion or SVG bridge overlays, and negative open insets keep outer shadows unclipped.
 */
export function createLiquidPopoverMotion(anchor: LiquidPopoverAnchor) {
  const cfg = LIQUID_POPOVER_SEEDS[anchor]

  return {
    initial: {
      opacity: 0,
      y: cfg.seedY,
      scale: 0.94,
      clipPath: cfg.seedClip
    },
    animate: {
      opacity: 1,
      y: 0,
      scale: 1,
      clipPath: POPOVER_OPEN_CLIP
    },
    exit: {
      opacity: 0,
      y: cfg.seedY * 0.5,
      scale: 0.96,
      clipPath: cfg.seedClip,
      transition: {
        duration: LIQUID_MS.popoverExit / 1000,
        ease: EASE_BLOOM,
        opacity: { duration: 0.2, ease: EASE_BLOOM }
      }
    },
    transition: {
      duration: LIQUID_MS.popover / 1000,
      ease: EASE_BLOOM,
      opacity: { duration: 0.32, delay: 0.08, ease: EASE_BLOOM }
    }
  }
}

export const POPOVER_DROP = createLiquidPopoverMotion('top-center')

export const POPOVER_RISE = createLiquidPopoverMotion('bottom-center')

export const SHEET_BOTTOM = {
  initial: { y: '100%', opacity: 0.92 },
  animate: { y: 0, opacity: 1 },
  exit: {
    y: '100%',
    opacity: 0.85,
    transition: { duration: 0.38, ease: EASE_LIQUID }
  },
  transition: SPRING_CRISP
}

export const DRAWER_RIGHT = {
  initial: { x: '100%', opacity: 0.96 },
  animate: { x: 0, opacity: 1 },
  exit: {
    x: '100%',
    opacity: 0.92,
    transition: { duration: 0.38, ease: EASE_LIQUID }
  },
  transition: SPRING_CRISP
}

export const INLINE_REVEAL = {
  initial: { opacity: 0, y: -6, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.985 },
  transition: SPRING_CRISP
}

/** Micro-morph for icon state swaps (copy -> check, eye, send/stop, chevrons) */
export const ICON_SWAP = {
  initial: { opacity: 0, scale: 0.65 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.65 },
  transition: SPRING_SNAPPY
}

/** Liquid droplet bud emergence/retraction for state-driven badges detaching from a host capsule */
export const LIQUID_BUD = {
  initial: {
    opacity: 0.18,
    x: -14,
    scaleX: 0.36,
    scaleY: 0.42,
    clipPath: 'inset(22% 76% 22% 0% round 999px)'
  },
  animate: {
    opacity: 1,
    x: 0,
    scaleX: 1,
    scaleY: 1,
    clipPath: 'inset(0% 0% 0% 0% round 999px)'
  },
  exit: {
    opacity: 0,
    x: -12,
    scaleX: 0.38,
    scaleY: 0.44,
    clipPath: 'inset(22% 78% 22% 0% round 999px)'
  },
  // Why: 胶囊小徽标允许 <= 0.14 的轻弹性，从紧凑圆球液滴种子分离膨胀为完整胶囊。
  transition: {
    type: 'spring' as const,
    visualDuration: 0.68,
    bounce: 0.12
  }
}

/** Stretch-then-snap recoil keyframes for host capsule when a liquid droplet bud detaches or merges */
export const LIQUID_PUSH = {
  keyframes: {
    scaleX: [1, 1.08, 0.972, 1],
    scaleY: [1, 0.945, 1.022, 1]
  },
  transition: {
    duration: 0.38,
    ease: EASE_OUT
  }
}

/**
 * Directional horizontal crossfade for ordered page/tab stages.
 * Why: Omit `filter` and `scale` here so settled full-page wrappers do not keep
 * `filter: blur(0px)` active, which would establish a CSS containing block and trap
 * any `position: fixed` or `position: sticky` descendants inside long scrollable tabs.
 */
export function createDirectionalSwap(direction: number, distance = 22) {
  return {
    initial: { opacity: 0, x: direction * distance },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: direction * -Math.round(distance * 0.65) },
    transition: SPRING_PAGE
  }
}

/**
 * Checks whether the user prefers reduced motion via OS/browser media query.
 * Used by JS/rAF animations that cannot rely purely on CSS media rules.
 */
export function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
