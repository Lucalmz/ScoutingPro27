import { useEffect, useRef, useState } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  Line,
  LineBasicMaterial,
  LineSegments,
  OctahedronGeometry,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  WebGLRenderer,
} from 'three';

import type { PortalTheme } from '@/types/portal';

export interface HeroWebGLCanvasProps {
  readonly className?: string;
  readonly theme?: PortalTheme;
}

interface HeroPalette {
  readonly outerHex: number;
  readonly outerOpacity: number;
  readonly innerHex: number;
  readonly innerOpacity: number;
  readonly ringHex: number;
  readonly ringOpacity: number;
  readonly neutralHex: number;
  readonly neutralOpacity: number;
  readonly signalHex: number;
  readonly canvasRingRgba: string;
  readonly canvasNeutralRgb: string;
  readonly canvasSignalRgb: string;
}

function getHeroPalette(theme: PortalTheme): HeroPalette {
  if (theme === 'light') {
    return {
      outerHex: 0x1e242b,
      outerOpacity: 0.14,
      innerHex: 0x4b5563,
      innerOpacity: 0.2,
      ringHex: 0x5c5850,
      ringOpacity: 0.26,
      neutralHex: 0x181c20,
      neutralOpacity: 0.42,
      signalHex: 0x048a3e,
      canvasRingRgba: 'rgba(17, 18, 20, 0.11)',
      canvasNeutralRgb: '24, 28, 32',
      canvasSignalRgb: '4, 138, 62',
    };
  }
  return {
    outerHex: 0xecebe7,
    outerOpacity: 0.11,
    innerHex: 0x9ca3af,
    innerOpacity: 0.17,
    ringHex: 0x757168,
    ringOpacity: 0.25,
    neutralHex: 0xecebe7,
    neutralOpacity: 0.48,
    signalHex: 0x00c758,
    canvasRingRgba: 'rgba(236, 235, 231, 0.09)',
    canvasNeutralRgb: '236, 235, 231',
    canvasSignalRgb: '0, 199, 88',
  };
}

interface Node2D {
  x: number;
  y: number;
  z: number;
  isSignal: boolean;
}

/**
 * Lightweight Three.js geodesic wireframe & P2P telemetry node anchor.
 * Pauses off-screen/hidden tabs and resumes cleanly on re-entry,
 * freezes to one static frame under reduced-motion,
 * and falls back gracefully to Canvas 2D projection if WebGL is unavailable.
 */
export function HeroWebGLCanvas({ className = '', theme = 'dark' }: HeroWebGLCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallbackMode, setFallbackMode] = useState<'webgl' | 'canvas2d' | 'static'>('webgl');
  const themeRef = useRef<PortalTheme>(theme);
  const applyThemeRef = useRef<((next: PortalTheme) => void) | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    applyThemeRef.current?.(theme);
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

    let reducedMotion = motionQuery.matches;
    let isVisible = true;
    let isDocumentActive = document.visibilityState !== 'hidden';
    let disposed = false;
    let rafId = 0;

    let pointerTargetX = 0;
    let pointerTargetY = 0;
    let pointerCurrentX = 0;
    let pointerCurrentY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      if (!finePointerQuery.matches || reducedMotion) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      pointerTargetX = nx * 0.18;
      pointerTargetY = ny * 0.12;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    let cleanupRender: (() => void) | null = null;
    let renderSingleFrame: (() => void) | null = null;
    let resumeLoop: (() => void) | null = null;

    const pauseLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    // Attempt Three.js WebGL initialization first
    try {
      const renderer = new WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });

      const scene = new Scene();
      const camera = new PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0.15, 6.4);

      const rootGroup = new Group();
      scene.add(rootGroup);

      const initPalette = getHeroPalette(themeRef.current);

      // Outer geodesic frame
      const outerIco = new IcosahedronGeometry(2.35, 2);
      const outerEdges = new EdgesGeometry(outerIco, 1);
      const outerMat = new LineBasicMaterial({
        color: initPalette.outerHex,
        transparent: true,
        opacity: initPalette.outerOpacity,
      });
      const outerWire = new LineSegments(outerEdges, outerMat);
      rootGroup.add(outerWire);

      // Inner structural core
      const innerOcta = new OctahedronGeometry(1.36, 1);
      const innerEdges = new EdgesGeometry(innerOcta, 1);
      const innerMat = new LineBasicMaterial({
        color: initPalette.innerHex,
        transparent: true,
        opacity: initPalette.innerOpacity,
      });
      const innerWire = new LineSegments(innerEdges, innerMat);
      rootGroup.add(innerWire);

      // Equator orbital calibration ring
      const ringSegments = 96;
      const ringPositions = new Float32Array((ringSegments + 1) * 3);
      for (let i = 0; i <= ringSegments; i += 1) {
        const theta = (i / ringSegments) * Math.PI * 2;
        ringPositions[i * 3] = Math.cos(theta) * 2.75;
        ringPositions[i * 3 + 1] = 0;
        ringPositions[i * 3 + 2] = Math.sin(theta) * 2.75;
      }
      const ringGeo = new BufferGeometry();
      ringGeo.setAttribute('position', new BufferAttribute(ringPositions, 3));
      const ringMat = new LineBasicMaterial({
        color: initPalette.ringHex,
        transparent: true,
        opacity: initPalette.ringOpacity,
      });
      const ringLine = new Line(ringGeo, ringMat);
      ringLine.rotation.x = Math.PI * 0.38;
      ringLine.rotation.z = -0.18;
      rootGroup.add(ringLine);

      // Neutral spatial particle mesh + sparse signal peer nodes
      const totalNeutral = 240;
      const neutralPositions = new Float32Array(totalNeutral * 3);
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < totalNeutral; i += 1) {
        const y = 1 - (i / (totalNeutral - 1)) * 2;
        const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * i;
        const r = 1.85 + ((i * 37) % 100) * 0.011;
        neutralPositions[i * 3] = Math.cos(theta) * radiusAtY * r;
        neutralPositions[i * 3 + 1] = y * r;
        neutralPositions[i * 3 + 2] = Math.sin(theta) * radiusAtY * r;
      }
      const neutralGeo = new BufferGeometry();
      neutralGeo.setAttribute('position', new BufferAttribute(neutralPositions, 3));
      const neutralMat = new PointsMaterial({
        color: initPalette.neutralHex,
        size: 0.032,
        transparent: true,
        opacity: initPalette.neutralOpacity,
        sizeAttenuation: true,
      });
      const neutralPoints = new Points(neutralGeo, neutralMat);
      rootGroup.add(neutralPoints);

      const totalSignal = 12;
      const signalPositions = new Float32Array(totalSignal * 3);
      for (let i = 0; i < totalSignal; i += 1) {
        const y = 1 - ((i + 0.5) / totalSignal) * 2;
        const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * (i * 19 + 5);
        const r = 2.36;
        signalPositions[i * 3] = Math.cos(theta) * radiusAtY * r;
        signalPositions[i * 3 + 1] = y * r;
        signalPositions[i * 3 + 2] = Math.sin(theta) * radiusAtY * r;
      }
      const signalGeo = new BufferGeometry();
      signalGeo.setAttribute('position', new BufferAttribute(signalPositions, 3));
      const signalMat = new PointsMaterial({
        color: initPalette.signalHex,
        size: 0.058,
        transparent: true,
        opacity: 0.88,
        sizeAttenuation: true,
      });
      const signalPoints = new Points(signalGeo, signalMat);
      rootGroup.add(signalPoints);

      applyThemeRef.current = (nextTheme) => {
        const pal = getHeroPalette(nextTheme);
        outerMat.color.setHex(pal.outerHex);
        outerMat.opacity = pal.outerOpacity;
        innerMat.color.setHex(pal.innerHex);
        innerMat.opacity = pal.innerOpacity;
        ringMat.color.setHex(pal.ringHex);
        ringMat.opacity = pal.ringOpacity;
        neutralMat.color.setHex(pal.neutralHex);
        neutralMat.opacity = pal.neutralOpacity;
        signalMat.color.setHex(pal.signalHex);
        renderSingleFrame?.();
      };

      const syncSize = () => {
        const rect = container.getBoundingClientRect();
        const width = Math.max(1, Math.floor(rect.width));
        const height = Math.max(1, Math.floor(rect.height));
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };

      syncSize();
      rootGroup.rotation.set(0.24, 0.42, 0);

      renderSingleFrame = () => {
        if (disposed) return;
        renderer.render(scene, camera);
      };

      const resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncSize();
              renderSingleFrame?.();
            })
          : null;
      resizeObserver?.observe(container);

      let lastTime = performance.now();
      const tick = (now: number) => {
        if (disposed || reducedMotion || !isVisible || !isDocumentActive) {
          rafId = 0;
          return;
        }
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        pointerCurrentX += (pointerTargetX - pointerCurrentX) * 0.04;
        pointerCurrentY += (pointerTargetY - pointerCurrentY) * 0.04;

        outerWire.rotation.y += dt * 0.055;
        outerWire.rotation.x += dt * 0.018;
        innerWire.rotation.y -= dt * 0.085;
        innerWire.rotation.z += dt * 0.03;
        neutralPoints.rotation.y += dt * 0.04;
        signalPoints.rotation.y += dt * 0.055;
        ringLine.rotation.y += dt * 0.035;

        rootGroup.rotation.y = 0.42 + pointerCurrentX;
        rootGroup.rotation.x = 0.24 + pointerCurrentY;

        renderer.render(scene, camera);
        rafId = window.requestAnimationFrame(tick);
      };

      resumeLoop = () => {
        if (disposed) return;
        if (reducedMotion || !isVisible || !isDocumentActive) {
          renderSingleFrame?.();
          return;
        }
        if (rafId === 0) {
          lastTime = performance.now();
          rafId = window.requestAnimationFrame(tick);
        }
      };

      resumeLoop();

      cleanupRender = () => {
        pauseLoop();
        resizeObserver?.disconnect();
        outerIco.dispose();
        outerEdges.dispose();
        outerMat.dispose();
        innerOcta.dispose();
        innerEdges.dispose();
        innerMat.dispose();
        ringGeo.dispose();
        ringMat.dispose();
        neutralGeo.dispose();
        neutralMat.dispose();
        signalGeo.dispose();
        signalMat.dispose();
        renderer.dispose();
      };
    } catch {
      // Graceful Canvas 2D geodesic wireframe fallback when WebGL is unavailable
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setFallbackMode('static');
      } else {
        setFallbackMode('canvas2d');
        const nodes: Node2D[] = [];
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        const count = 90;
        for (let i = 0; i < count; i += 1) {
          const y = 1 - (i / (count - 1)) * 2;
          const r = Math.sqrt(Math.max(0, 1 - y * y));
          const theta = goldenAngle * i;
          nodes.push({
            x: Math.cos(theta) * r,
            y,
            z: Math.sin(theta) * r,
            isSignal: i % 9 === 0,
          });
        }

        let angle = 0.4;
        const draw2D = () => {
          const rect = container.getBoundingClientRect();
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const w = Math.max(1, Math.floor(rect.width));
          const h = Math.max(1, Math.floor(rect.height));
          canvas.width = w * dpr;
          canvas.height = h * dpr;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          const cx = w * 0.5;
          const cy = h * 0.46;
          const radius = Math.min(w, h) * 0.34;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);

          const pal = getHeroPalette(themeRef.current);
          ctx.strokeStyle = pal.canvasRingRgba;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(cx, cy, radius * 1.15, radius * 0.42, -0.18, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, radius * 0.92, 0, Math.PI * 2);
          ctx.stroke();

          const projected = nodes.map((node) => {
            const rx = node.x * cosA - node.z * sinA;
            const rz = node.x * sinA + node.z * cosA;
            const scale = 2.6 / (2.6 - rz);
            return {
              px: cx + rx * radius * scale,
              py: cy + node.y * radius * scale,
              rz,
              isSignal: node.isSignal,
            };
          });

          for (const p of projected) {
            const alpha = Math.max(0.14, (p.rz + 1) * 0.38);
            ctx.fillStyle = p.isSignal
              ? `rgba(${pal.canvasSignalRgb}, ${Math.min(0.9, alpha + 0.3)})`
              : `rgba(${pal.canvasNeutralRgb}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(p.px, p.py, p.isSignal ? 2.4 : 1.4, 0, Math.PI * 2);
            ctx.fill();
          }
        };

        renderSingleFrame = draw2D;
        applyThemeRef.current = () => {
          draw2D();
        };
        let lastTime = performance.now();
        const tick2D = (now: number) => {
          if (disposed || reducedMotion || !isVisible || !isDocumentActive) {
            rafId = 0;
            return;
          }
          const dt = Math.min((now - lastTime) / 1000, 0.05);
          lastTime = now;
          angle += dt * 0.14;
          draw2D();
          rafId = window.requestAnimationFrame(tick2D);
        };

        resumeLoop = () => {
          if (disposed) return;
          if (reducedMotion || !isVisible || !isDocumentActive) {
            draw2D();
            return;
          }
          if (rafId === 0) {
            lastTime = performance.now();
            rafId = window.requestAnimationFrame(tick2D);
          }
        };

        resumeLoop();

        const resizeObserver =
          typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                draw2D();
              })
            : null;
        resizeObserver?.observe(container);

        cleanupRender = () => {
          pauseLoop();
          resizeObserver?.disconnect();
        };
      }
    }

    // Pause background WebGL/Canvas rendering when offscreen or tab hidden, and resume cleanly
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
                resumeLoop?.();
              }
            },
            { threshold: 0.01 },
          )
        : null;
    io?.observe(container);

    const handleContentVisibility = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped;
      if (typeof skipped === 'boolean') {
        isVisible = !skipped;
        if (skipped) {
          pauseLoop();
        } else {
          resumeLoop?.();
        }
      }
    };
    container.addEventListener('contentvisibilityautostatechange', handleContentVisibility);

    const handleVisibilityChange = () => {
      isDocumentActive = document.visibilityState !== 'hidden';
      if (!isDocumentActive) {
        pauseLoop();
      } else {
        resumeLoop?.();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        pauseLoop();
        renderSingleFrame?.();
      } else {
        resumeLoop?.();
      }
    };
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      disposed = true;
      applyThemeRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('contentvisibilityautostatechange', handleContentVisibility);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
      io?.disconnect();
      cleanupRender?.();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {/* Subtle monochrome geodesic CSS fallback if both WebGL and Canvas 2D are absent */}
      {fallbackMode === 'static' ? (
        <svg viewBox="0 0 800 600" className="h-full w-full opacity-25" fill="none" aria-hidden="true">
          <circle cx="400" cy="280" r="190" stroke="var(--foreground)" strokeWidth="1" strokeDasharray="4 6" />
          <ellipse cx="400" cy="280" rx="240" ry="90" stroke="var(--muted-foreground)" strokeWidth="1" />
          <circle cx="520" cy="215" r="3" fill="var(--signal-live)" />
          <circle cx="295" cy="340" r="3" fill="var(--signal-live)" />
        </svg>
      ) : (
        <canvas ref={canvasRef} className="block h-full w-full" />
      )}
      {/* Bottom and center readability vignette */}
      <div
        className="absolute inset-0 bg-gradient-to-b from-[var(--background)]/45 via-transparent to-[var(--background)]"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0"
        style={{ backgroundImage: 'var(--hero-center-scrim)' }}
        aria-hidden="true"
      />
    </div>
  );
}
