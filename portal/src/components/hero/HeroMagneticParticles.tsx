import { useEffect, useRef } from 'react';
import type { PortalTheme } from '@/types/portal';

export interface HeroMagneticParticlesProps {
  readonly theme?: PortalTheme;
  readonly className?: string;
}

interface ConstellationNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseVx: number;
  baseVy: number;
  radius: number;
  isGreen: boolean;
  captured: boolean;
  releaseCooldown: number;
}

const LINK_DIST = 78;
const MOUSE_LINK_DIST = 165;
const MOUSE_CUSHION_RADIUS = 38;
const MAX_MOUSE_CAPTURE = 8;
const RELEASE_COOLDOWN_SEC = 2.8;
const MAX_SPEED = 115;

function halton(index: number, base: number): number {
  let result = 0;
  let f = 1 / base;
  let i = index;
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

function buildConstellationField(width: number, height: number): ConstellationNode[] {
  const areaCount = Math.round((width * height) / 9200);
  const count = Math.max(52, Math.min(132, areaCount));
  const nodes: ConstellationNode[] = [];
  const cx = width * 0.5;
  const cy = height * 0.47;
  const rx = Math.max(120, width * 0.25);
  const ry = Math.max(110, height * 0.28);

  for (let i = 0; i < count; i += 1) {
    // Halton (base 2, base 3) keeps initial scatter organic without stripe banding
    const seedX = halton(i + 1, 2);
    const seedY = halton(i + 1, 3);
    const seedA = halton(i + 1, 5);
    const seedS = halton(i + 1, 7);

    let px = (0.03 + seedX * 0.94) * width;
    let py = (0.06 + seedY * 0.88) * height;

    // Bias ~85% of dots outward onto the left/right margins around the center icosahedron
    const ndx = (px - cx) / rx;
    const ndy = (py - cy) / ry;
    const ellipDist = Math.hypot(ndx, ndy);
    if (ellipDist < 1.0 && i % 6 !== 0) {
      const pushScale = (1.06 + seedS * 0.45) / Math.max(0.18, ellipDist);
      px = Math.max(16, Math.min(width - 16, cx + ndx * rx * pushScale));
      py = Math.max(24, Math.min(height - 24, cy + ndy * ry * pushScale));
    }

    const angle = seedA * Math.PI * 2;
    const speed = 11 + seedS * 15;
    const baseVx = Math.cos(angle) * speed;
    const baseVy = Math.sin(angle) * speed;

    nodes.push({
      x: px,
      y: py,
      vx: baseVx,
      vy: baseVy,
      baseVx,
      baseVy,
      radius: 0.85 + seedS * 0.7,
      isGreen: i % 3 === 0,
      captured: false,
      releaseCooldown: 0,
    });
  }

  return nodes;
}

/**
 * Interactive Wallpaper-style constellation particle-and-stick network:
 * Drifting nodes form proximity line meshes across the Hero, connect crisp signal-green
 * sticks to the pointer cursor, and flow smoothly toward/around the cursor.
 */
export function HeroMagneticParticles({
  theme = 'dark',
  className = '',
}: HeroMagneticParticlesProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeRef = useRef<PortalTheme>(theme);
  const redrawRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    redrawRef.current?.();
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

    let reducedMotion = motionQuery.matches;
    let isVisible = true;
    let isDocumentActive = document.visibilityState !== 'hidden';
    let disposed = false;
    let rafId = 0;

    let width = 1;
    let height = 1;
    let nodes: ConstellationNode[] = [];
    const capturedQueue: number[] = [];

    let pointerActive = false;
    let targetMouseX = 0;
    let targetMouseY = 0;
    let smoothMouseX = 0;
    let smoothMouseY = 0;

    const releaseAllCaptured = () => {
      for (const idx of capturedQueue) {
        const node = nodes[idx];
        if (node) {
          node.captured = false;
          node.releaseCooldown = 0;
        }
      }
      capturedQueue.length = 0;
    };

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextW = Math.max(1, Math.floor(rect.width));
      const nextH = Math.max(1, Math.floor(rect.height));
      const needsRebuild =
        nodes.length === 0 || Math.abs(nextW - width) > 24 || Math.abs(nextH - height) > 24;

      width = nextW;
      height = nextH;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (needsRebuild) {
        capturedQueue.length = 0;
        nodes = buildConstellationField(width, height);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!finePointerQuery.matches || reducedMotion) {
        clearPointer();
        return;
      }
      const rect = container.getBoundingClientRect();
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        clearPointer();
        return;
      }

      const nextX = event.clientX - rect.left;
      const nextY = event.clientY - rect.top;
      if (!pointerActive) {
        smoothMouseX = nextX;
        smoothMouseY = nextY;
      }
      targetMouseX = nextX;
      targetMouseY = nextY;
      pointerActive = true;
    };

    const clearPointer = () => {
      pointerActive = false;
      releaseAllCaptured();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('blur', clearPointer);
    document.addEventListener('pointerleave', clearPointer);

    const pauseLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const drawFrame = () => {
      const isLight = themeRef.current === 'light';
      ctx.clearRect(0, 0, width, height);
      ctx.shadowBlur = 0;

      const neutralRgb = isLight ? '51, 65, 85' : '236, 235, 231';
      const signalRgb = isLight ? '4, 138, 62' : '0, 199, 88';
      const linkDistSq = LINK_DIST * LINK_DIST;

      // 1. Global node-to-node constellation sticks
      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i]!;
        const aNearMouse = pointerActive && a.captured;

        for (let j = i + 1; j < nodes.length; j += 1) {
          const b = nodes[j]!;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq >= linkDistSq) continue;

          const d = Math.sqrt(distSq);
          const t = 1 - d / LINK_DIST;
          const bNearMouse = pointerActive && b.captured;
          const greenEdge = aNearMouse || bNearMouse || (a.isGreen && b.isGreen);

          ctx.lineWidth = greenEdge ? 1.25 : 1.05;
          ctx.strokeStyle = greenEdge
            ? `rgba(${signalRgb}, ${(t * (isLight ? 0.44 : 0.46)).toFixed(3)})`
            : `rgba(${neutralRgb}, ${(t * (isLight ? 0.23 : 0.18)).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // 2. Capped FIFO signal-green sticks converging on the live mouse cursor (max MAX_MOUSE_CAPTURE)
      if (pointerActive) {
        ctx.lineWidth = 1.45;
        for (let k = 0; k < capturedQueue.length; k += 1) {
          const n = nodes[capturedQueue[k]!];
          if (!n) continue;
          const d = Math.hypot(smoothMouseX - n.x, smoothMouseY - n.y);
          if (d >= MOUSE_LINK_DIST + 24) continue;
          const alpha = Math.max(0.08, (1 - d / (MOUSE_LINK_DIST + 24)) * 0.66);
          ctx.strokeStyle = `rgba(${signalRgb}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(n.x, n.y);
          ctx.lineTo(smoothMouseX, smoothMouseY);
          ctx.stroke();
        }

        ctx.fillStyle = `rgba(${signalRgb}, 0.68)`;
        ctx.beginPath();
        ctx.arc(smoothMouseX, smoothMouseY, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Constellation node dots
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!;
        let nearRatio = 0;
        if (pointerActive && n.captured) {
          const d = Math.hypot(smoothMouseX - n.x, smoothMouseY - n.y);
          if (d < MOUSE_LINK_DIST + 24) {
            nearRatio = 1 - d / (MOUSE_LINK_DIST + 24);
          }
        }
        const r = n.radius + nearRatio * 0.7;

        if (nearRatio > 0) {
          const alpha = Math.min(0.95, 0.48 + nearRatio * 0.48);
          ctx.fillStyle = `rgba(${signalRgb}, ${alpha.toFixed(3)})`;
        } else if (n.isGreen) {
          ctx.fillStyle = isLight ? 'rgba(4, 138, 62, 0.56)' : 'rgba(0, 199, 88, 0.62)';
        } else {
          ctx.fillStyle = isLight
            ? `rgba(${neutralRgb}, 0.34)`
            : `rgba(${neutralRgb}, 0.30)`;
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    redrawRef.current = drawFrame;

    let lastTime = performance.now();

    const stepPhysics = (dt: number) => {
      if (pointerActive) {
        const cursorLerp = 1 - Math.exp(-20 * dt);
        smoothMouseX += (targetMouseX - smoothMouseX) * cursorLerp;
        smoothMouseY += (targetMouseY - smoothMouseY) * cursorLerp;
      } else if (capturedQueue.length > 0) {
        releaseAllCaptured();
      }

      const relax = 1 - Math.exp(-2.2 * dt);
      const margin = 12;
      const cx = width * 0.5;
      const cy = height * 0.47;
      const rx = Math.max(120, width * 0.22);
      const ry = Math.max(110, height * 0.25);

      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]!;
        if (n.releaseCooldown > 0) {
          n.releaseCooldown = Math.max(0, n.releaseCooldown - dt);
        }

        // Relax smoothly toward steady cruising drift
        n.vx += (n.baseVx - n.vx) * relax;
        n.vy += (n.baseVy - n.vy) * relax;

        // Gentle outward nudge if a dot wanders deep behind the center title/icosahedron
        if (!pointerActive) {
          if (n.captured) {
            n.captured = false;
          }
          const ndx = (n.x - cx) / rx;
          const ndy = (n.y - cy) / ry;
          const ellipDist = Math.hypot(ndx, ndy);
          if (ellipDist < 0.85 && ellipDist > 0.001) {
            const gentleOut = (0.85 - ellipDist) * 26 * dt;
            n.vx += (ndx / ellipDist) * gentleOut;
            n.vy += (ndy / ellipDist) * gentleOut;
          }
        }

        if (pointerActive) {
          const dx = smoothMouseX - n.x;
          const dy = smoothMouseY - n.y;
          const d = Math.hypot(dx, dy);

          if (n.captured && d > MOUSE_LINK_DIST + 24) {
            // Node left the active capture zone (e.g. fast cursor sweep) — free its slot
            n.captured = false;
            const qIdx = capturedQueue.indexOf(i);
            if (qIdx >= 0) capturedQueue.splice(qIdx, 1);
          } else if (!n.captured && n.releaseCooldown <= 0 && d < MOUSE_LINK_DIST) {
            // FIFO cap: evict oldest captured particle when reaching MAX_MOUSE_CAPTURE
            if (capturedQueue.length >= MAX_MOUSE_CAPTURE) {
              const evictedIdx = capturedQueue.shift();
              if (evictedIdx !== undefined) {
                const evicted = nodes[evictedIdx];
                if (evicted) {
                  evicted.captured = false;
                  evicted.releaseCooldown = RELEASE_COOLDOWN_SEC;
                }
              }
            }
            n.captured = true;
            capturedQueue.push(i);
          }

          if (d > 0.001) {
            const nx = dx / d;
            const ny = dy / d;
            if (n.captured) {
              if (d > 42) {
                const pull = ((MOUSE_LINK_DIST - d) / MOUSE_LINK_DIST) * 95 * dt;
                n.vx += nx * pull;
                n.vy += ny * pull;
              } else if (d < MOUSE_CUSHION_RADIUS) {
                // Soft cushion prevents captured dots collapsing onto a single pixel
                const push = ((MOUSE_CUSHION_RADIUS - d) / MOUSE_CUSHION_RADIUS) * 85 * dt;
                n.vx -= nx * push;
                n.vy -= ny * push;
              }
            } else if (n.releaseCooldown > 0 && d < MOUSE_LINK_DIST * 0.72) {
              // Gently disperse FIFO-evicted nodes outward so they don't linger in the ring
              const releasePush = ((MOUSE_LINK_DIST * 0.72 - d) / (MOUSE_LINK_DIST * 0.72)) * 34 * dt;
              n.vx -= nx * releasePush;
              n.vy -= ny * releasePush;
            } else if (d < MOUSE_CUSHION_RADIUS) {
              const push = ((MOUSE_CUSHION_RADIUS - d) / MOUSE_CUSHION_RADIUS) * 70 * dt;
              n.vx -= nx * push;
              n.vy -= ny * push;
            }
          }
        }

        const speed = Math.hypot(n.vx, n.vy);
        if (speed > MAX_SPEED) {
          const scale = MAX_SPEED / speed;
          n.vx *= scale;
          n.vy *= scale;
        }

        n.x += n.vx * dt;
        n.y += n.vy * dt;

        // Soft boundary bounce keeps nodes evenly distributed across the Hero
        if (n.x < -margin) {
          n.x = -margin;
          n.vx = Math.abs(n.vx);
          n.baseVx = Math.abs(n.baseVx);
        } else if (n.x > width + margin) {
          n.x = width + margin;
          n.vx = -Math.abs(n.vx);
          n.baseVx = -Math.abs(n.baseVx);
        }

        if (n.y < -margin) {
          n.y = -margin;
          n.vy = Math.abs(n.vy);
          n.baseVy = Math.abs(n.baseVy);
        } else if (n.y > height + margin) {
          n.y = height + margin;
          n.vy = -Math.abs(n.vy);
          n.baseVy = -Math.abs(n.baseVy);
        }
      }
    };

    const tick = (now: number) => {
      if (disposed || reducedMotion || !isVisible || !isDocumentActive) {
        rafId = 0;
        return;
      }
      const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
      lastTime = now;

      stepPhysics(dt);
      drawFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    const resumeOrRenderStatic = () => {
      if (disposed) return;
      if (!pointerActive && capturedQueue.length > 0) {
        releaseAllCaptured();
      }
      if (reducedMotion || !isVisible || !isDocumentActive) {
        pointerActive = false;
        releaseAllCaptured();
        drawFrame();
        return;
      }
      if (rafId === 0) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    syncSize();
    resumeOrRenderStatic();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncSize();
            drawFrame();
          })
        : null;
    resizeObserver?.observe(container);

    const handleContentVisibility = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped;
      if (typeof skipped === 'boolean') {
        isVisible = !skipped;
        if (skipped) {
          pauseLoop();
        } else {
          resumeOrRenderStatic();
        }
      }
    };
    container.addEventListener('contentvisibilityautostatechange', handleContentVisibility);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry) return;
              isVisible = entry.isIntersecting;
              if (!isVisible) {
                pauseLoop();
              } else {
                resumeOrRenderStatic();
              }
            },
            { rootMargin: '200px', threshold: 0.01 },
          )
        : null;
    io?.observe(container);

    const handleVisibilityChange = () => {
      isDocumentActive = document.visibilityState !== 'hidden';
      if (!isDocumentActive) {
        pointerActive = false;
        pauseLoop();
      } else {
        resumeOrRenderStatic();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        pointerActive = false;
        pauseLoop();
        drawFrame();
      } else {
        resumeOrRenderStatic();
      }
    };
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      disposed = true;
      redrawRef.current = null;
      pauseLoop();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('blur', clearPointer);
      document.removeEventListener('pointerleave', clearPointer);
      container.removeEventListener('contentvisibilityautostatechange', handleContentVisibility);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
      resizeObserver?.disconnect();
      io?.disconnect();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`hero-canvas-layer pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
