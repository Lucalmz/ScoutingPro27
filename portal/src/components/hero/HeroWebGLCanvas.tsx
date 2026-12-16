import { useEffect, useRef, useState } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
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

import { HeroMagneticParticles } from '@/components/hero/HeroMagneticParticles';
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
  readonly activeEdgeHex: number;
  readonly activeEdgeOpacity: number;
  readonly neutralHex: number;
  readonly neutralOpacity: number;
  readonly signalHex: number;
  readonly pulseHex: number;
  readonly canvasRingRgba: string;
  readonly canvasEdgeRgba: string;
  readonly canvasActiveEdgeRgba: string;
  readonly canvasNeutralRgb: string;
  readonly canvasSignalRgb: string;
}

function getHeroPalette(theme: PortalTheme): HeroPalette {
  if (theme === 'light') {
    return {
      outerHex: 0x181d24,
      outerOpacity: 0.26,
      innerHex: 0x3b4452,
      innerOpacity: 0.28,
      ringHex: 0x4a4740,
      ringOpacity: 0.34,
      activeEdgeHex: 0x048a3e,
      activeEdgeOpacity: 0.52,
      neutralHex: 0x2a3545,
      neutralOpacity: 0.58,
      signalHex: 0x048a3e,
      pulseHex: 0x00b04f,
      canvasRingRgba: 'rgba(17, 18, 20, 0.22)',
      canvasEdgeRgba: 'rgba(24, 29, 36, 0.24)',
      canvasActiveEdgeRgba: 'rgba(4, 138, 62, 0.54)',
      canvasNeutralRgb: '42, 53, 69',
      canvasSignalRgb: '4, 138, 62',
    };
  }
  return {
    outerHex: 0xecebe7,
    outerOpacity: 0.22,
    innerHex: 0x9ca3af,
    innerOpacity: 0.26,
    ringHex: 0x8f8b82,
    ringOpacity: 0.34,
    activeEdgeHex: 0x00c758,
    activeEdgeOpacity: 0.55,
    neutralHex: 0xecebe7,
    neutralOpacity: 0.56,
    signalHex: 0x00c758,
    pulseHex: 0x39ff14,
    canvasRingRgba: 'rgba(236, 235, 231, 0.18)',
    canvasEdgeRgba: 'rgba(236, 235, 231, 0.22)',
    canvasActiveEdgeRgba: 'rgba(0, 199, 88, 0.55)',
    canvasNeutralRgb: '236, 235, 231',
    canvasSignalRgb: '0, 199, 88',
  };
}

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface IcoGraph {
  readonly vertices: readonly Vec3[];
  readonly edges: readonly [number, number][];
  readonly adj: readonly (readonly number[])[];
}

interface IcoPulseWalk {
  readonly vertexWalk: readonly number[];
  readonly speed: number;
  progress: number;
}

function buildIcosahedronGraph(edgesGeo: EdgesGeometry): IcoGraph {
  const posAttr = edgesGeo.getAttribute('position');
  const vertMap = new Map<string, number>();
  const vertices: Vec3[] = [];
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];
  const adjSets: Set<number>[] = [];

  const getVertexIndex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertices.length;
    vertMap.set(key, idx);
    vertices.push({ x, y, z });
    adjSets.push(new Set<number>());
    return idx;
  };

  for (let i = 0; i + 1 < posAttr.count; i += 2) {
    const a = getVertexIndex(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    const b = getVertexIndex(posAttr.getX(i + 1), posAttr.getY(i + 1), posAttr.getZ(i + 1));
    if (a === b) continue;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const edgeKey = `${lo}:${hi}`;
    if (!edgeSet.has(edgeKey)) {
      edgeSet.add(edgeKey);
      edges.push([lo, hi]);
      adjSets[lo]!.add(hi);
      adjSets[hi]!.add(lo);
    }
  }

  return {
    vertices,
    edges,
    adj: adjSets.map((s) => Array.from(s).sort((u, v) => u - v)),
  };
}

function buildPulseWalks(graph: IcoGraph, walkCount: number): IcoPulseWalk[] {
  const totalVerts = graph.vertices.length;
  if (totalVerts === 0) return [];

  const walks: IcoPulseWalk[] = [];
  for (let w = 0; w < walkCount; w += 1) {
    const hopCount = 5 + (w % 3);
    const start = (w * 11 + 3) % totalVerts;
    const vertexWalk: number[] = [start];
    let prev = -1;
    let curr = start;

    for (let step = 0; step < hopCount; step += 1) {
      const neighbors = graph.adj[curr] ?? [];
      if (neighbors.length === 0) break;
      const candidates = neighbors.filter((n) => n !== prev);
      const pool = candidates.length > 0 ? candidates : neighbors;
      const pick = pool[(w * 7 + step * 5) % pool.length]!;
      vertexWalk.push(pick);
      prev = curr;
      curr = pick;
    }

    if (vertexWalk.length >= 2) {
      walks.push({
        vertexWalk,
        speed: 0.14 + (w % 5) * 0.024,
        progress: (w * 0.17) % 1,
      });
    }
  }

  return walks;
}

function createCircleSpriteTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const sprite = document.createElement('canvas');
  sprite.width = 64;
  sprite.height = 64;
  const ctx = sprite.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.25)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new CanvasTexture(sprite);
  tex.needsUpdate = true;
  return tex;
}

function sampleWalkSegment(
  walk: IcoPulseWalk,
  vertices: readonly Vec3[],
): { hx: number; hy: number; hz: number; tx: number; ty: number; tz: number } {
  const hops = Math.max(1, walk.vertexWalk.length - 1);
  const wrappedProgress = ((walk.progress % 1) + 1) % 1;
  const scaled = wrappedProgress * hops;
  const hopIdx = Math.max(0, Math.min(hops - 1, Math.floor(scaled)));
  const t = scaled - hopIdx;
  const tailT = Math.max(0, t - 0.36);

  const a = vertices[walk.vertexWalk[hopIdx]!]!;
  const b = vertices[walk.vertexWalk[hopIdx + 1]!]!;

  return {
    hx: a.x + (b.x - a.x) * t,
    hy: a.y + (b.y - a.y) * t,
    hz: a.z + (b.z - a.z) * t,
    tx: a.x + (b.x - a.x) * tailT,
    ty: a.y + (b.y - a.y) * tailT,
    tz: a.z + (b.z - a.z) * tailT,
  };
}

/**
 * Hero Centerpiece + Plan A Blueprint Backdrop:
 * - Architectural 96px coordinate grid + 24px wing dots + emerald crosshairs
 * - Three.js Geodesic Icosahedron with vertex-to-vertex point-to-point CRDT edge pulses,
 *   inner structural octahedron, and equatorial orbital calibration ring
 * - Peripheral Wallpaper-style short scattered dots that link cleanly toward the pointer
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
      pointerTargetX = nx * 0.16;
      pointerTargetY = ny * 0.11;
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

      const initPal = getHeroPalette(themeRef.current);
      const circleSprite = createCircleSpriteTexture();

      // 1. Outer Geodesic Icosahedron group (wireframe + vertex graph + point-to-point pulses)
      const outerGroup = new Group();
      rootGroup.add(outerGroup);

      const outerIco = new IcosahedronGeometry(2.35, 2);
      const outerEdges = new EdgesGeometry(outerIco, 1);
      const outerMat = new LineBasicMaterial({
        color: initPal.outerHex,
        transparent: true,
        opacity: initPal.outerOpacity,
      });
      outerGroup.add(new LineSegments(outerEdges, outerMat));

      const icoGraph = buildIcosahedronGraph(outerEdges);
      const pulseWalks = buildPulseWalks(icoGraph, 10);

      // Signal-highlighted edges on icosahedron surface (~14 connected active links)
      const activeEdgePairs: [number, number][] = [];
      for (let i = 0; i < 14 && i < icoGraph.edges.length; i += 1) {
        const idx = (i * 19 + 5) % icoGraph.edges.length;
        activeEdgePairs.push(icoGraph.edges[idx]!);
      }
      const activeEdgeArr = new Float32Array(activeEdgePairs.length * 6);
      activeEdgePairs.forEach(([ai, bi], idx) => {
        const a = icoGraph.vertices[ai]!;
        const b = icoGraph.vertices[bi]!;
        const o = idx * 6;
        activeEdgeArr[o] = a.x;
        activeEdgeArr[o + 1] = a.y;
        activeEdgeArr[o + 2] = a.z;
        activeEdgeArr[o + 3] = b.x;
        activeEdgeArr[o + 4] = b.y;
        activeEdgeArr[o + 5] = b.z;
      });
      const activeEdgeGeo = new BufferGeometry();
      activeEdgeGeo.setAttribute('position', new BufferAttribute(activeEdgeArr, 3));
      const activeEdgeMat = new LineBasicMaterial({
        color: initPal.activeEdgeHex,
        transparent: true,
        opacity: initPal.activeEdgeOpacity,
      });
      outerGroup.add(new LineSegments(activeEdgeGeo, activeEdgeMat));

      // Circular vertex points on the icosahedron (neutral + signal-green nodes)
      const neutralVerts: Vec3[] = [];
      const signalVerts: Vec3[] = [];
      icoGraph.vertices.forEach((v, idx) => {
        if (idx % 6 === 0) signalVerts.push(v);
        else neutralVerts.push(v);
      });

      const neutralArr = new Float32Array(neutralVerts.length * 3);
      neutralVerts.forEach((v, i) => {
        neutralArr[i * 3] = v.x;
        neutralArr[i * 3 + 1] = v.y;
        neutralArr[i * 3 + 2] = v.z;
      });
      const neutralGeo = new BufferGeometry();
      neutralGeo.setAttribute('position', new BufferAttribute(neutralArr, 3));
      const neutralMat = new PointsMaterial({
        color: initPal.neutralHex,
        size: 0.068,
        map: circleSprite,
        alphaTest: 0.05,
        transparent: true,
        opacity: initPal.neutralOpacity,
        sizeAttenuation: true,
      });
      outerGroup.add(new Points(neutralGeo, neutralMat));

      const signalArr = new Float32Array(signalVerts.length * 3);
      signalVerts.forEach((v, i) => {
        signalArr[i * 3] = v.x;
        signalArr[i * 3 + 1] = v.y;
        signalArr[i * 3 + 2] = v.z;
      });
      const signalGeo = new BufferGeometry();
      signalGeo.setAttribute('position', new BufferAttribute(signalArr, 3));
      const signalMat = new PointsMaterial({
        color: initPal.signalHex,
        size: 0.095,
        map: circleSprite,
        alphaTest: 0.05,
        transparent: true,
        opacity: 0.92,
        sizeAttenuation: true,
      });
      outerGroup.add(new Points(signalGeo, signalMat));

      // Animated point-to-point edge pulses + trails directly on the icosahedron
      const pulseHeadArr = new Float32Array(pulseWalks.length * 3);
      const pulseTrailArr = new Float32Array(pulseWalks.length * 6);

      const pulseHeadGeo = new BufferGeometry();
      const pulseHeadAttr = new BufferAttribute(pulseHeadArr, 3);
      pulseHeadGeo.setAttribute('position', pulseHeadAttr);
      const pulseMat = new PointsMaterial({
        color: initPal.pulseHex,
        size: 0.115,
        map: circleSprite,
        alphaTest: 0.05,
        transparent: true,
        opacity: 0.96,
        sizeAttenuation: true,
      });
      outerGroup.add(new Points(pulseHeadGeo, pulseMat));

      const pulseTrailGeo = new BufferGeometry();
      const pulseTrailAttr = new BufferAttribute(pulseTrailArr, 3);
      pulseTrailGeo.setAttribute('position', pulseTrailAttr);
      const pulseTrailMat = new LineBasicMaterial({
        color: initPal.activeEdgeHex,
        transparent: true,
        opacity: 0.9,
      });
      outerGroup.add(new LineSegments(pulseTrailGeo, pulseTrailMat));

      const updatePulseBuffers = () => {
        for (let i = 0; i < pulseWalks.length; i += 1) {
          const seg = sampleWalkSegment(pulseWalks[i]!, icoGraph.vertices);
          const pIdx = i * 3;
          pulseHeadArr[pIdx] = seg.hx;
          pulseHeadArr[pIdx + 1] = seg.hy;
          pulseHeadArr[pIdx + 2] = seg.hz;

          const tIdx = i * 6;
          pulseTrailArr[tIdx] = seg.tx;
          pulseTrailArr[tIdx + 1] = seg.ty;
          pulseTrailArr[tIdx + 2] = seg.tz;
          pulseTrailArr[tIdx + 3] = seg.hx;
          pulseTrailArr[tIdx + 4] = seg.hy;
          pulseTrailArr[tIdx + 5] = seg.hz;
        }
        pulseHeadAttr.needsUpdate = true;
        pulseTrailAttr.needsUpdate = true;
      };
      updatePulseBuffers();

      // 2. Inner octahedron core
      const innerOcta = new OctahedronGeometry(1.36, 1);
      const innerEdges = new EdgesGeometry(innerOcta, 1);
      const innerMat = new LineBasicMaterial({
        color: initPal.innerHex,
        transparent: true,
        opacity: initPal.innerOpacity,
      });
      const innerWire = new LineSegments(innerEdges, innerMat);
      rootGroup.add(innerWire);

      // 3. Equator orbital calibration ring
      const ringSegments = 96;
      const ringPositions = new Float32Array((ringSegments + 1) * 3);
      for (let i = 0; i <= ringSegments; i += 1) {
        const theta = (i / ringSegments) * Math.PI * 2;
        ringPositions[i * 3] = Math.cos(theta) * 2.78;
        ringPositions[i * 3 + 1] = 0;
        ringPositions[i * 3 + 2] = Math.sin(theta) * 2.78;
      }
      const ringGeo = new BufferGeometry();
      ringGeo.setAttribute('position', new BufferAttribute(ringPositions, 3));
      const ringMat = new LineBasicMaterial({
        color: initPal.ringHex,
        transparent: true,
        opacity: initPal.ringOpacity,
      });
      const ringLine = new Line(ringGeo, ringMat);
      ringLine.rotation.x = Math.PI * 0.38;
      ringLine.rotation.z = -0.18;
      rootGroup.add(ringLine);

      applyThemeRef.current = (nextTheme) => {
        const pal = getHeroPalette(nextTheme);
        outerMat.color.setHex(pal.outerHex);
        outerMat.opacity = pal.outerOpacity;
        innerMat.color.setHex(pal.innerHex);
        innerMat.opacity = pal.innerOpacity;
        ringMat.color.setHex(pal.ringHex);
        ringMat.opacity = pal.ringOpacity;
        activeEdgeMat.color.setHex(pal.activeEdgeHex);
        activeEdgeMat.opacity = pal.activeEdgeOpacity;
        neutralMat.color.setHex(pal.neutralHex);
        neutralMat.opacity = pal.neutralOpacity;
        signalMat.color.setHex(pal.signalHex);
        pulseMat.color.setHex(pal.pulseHex);
        pulseTrailMat.color.setHex(pal.activeEdgeHex);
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
        const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
        lastTime = now;

        for (const walk of pulseWalks) {
          walk.progress = (((walk.progress + walk.speed * dt) % 1) + 1) % 1;
        }
        updatePulseBuffers();

        pointerCurrentX += (pointerTargetX - pointerCurrentX) * 0.04;
        pointerCurrentY += (pointerTargetY - pointerCurrentY) * 0.04;

        outerGroup.rotation.y += dt * 0.055;
        outerGroup.rotation.x += dt * 0.016;
        innerWire.rotation.y -= dt * 0.082;
        innerWire.rotation.z += dt * 0.028;
        ringLine.rotation.y += dt * 0.032;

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
        activeEdgeGeo.dispose();
        activeEdgeMat.dispose();
        neutralGeo.dispose();
        neutralMat.dispose();
        signalGeo.dispose();
        signalMat.dispose();
        pulseHeadGeo.dispose();
        pulseMat.dispose();
        pulseTrailGeo.dispose();
        pulseTrailMat.dispose();
        innerOcta.dispose();
        innerEdges.dispose();
        innerMat.dispose();
        ringGeo.dispose();
        ringMat.dispose();
        circleSprite?.dispose();
        renderer.dispose();
      };
    } catch {
      // Graceful Canvas 2D geodesic icosahedron + vertex pulse fallback
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setFallbackMode('static');
      } else {
        setFallbackMode('canvas2d');
        const fallbackIco = new IcosahedronGeometry(1, 1);
        const fallbackEdges = new EdgesGeometry(fallbackIco, 1);
        const graph = buildIcosahedronGraph(fallbackEdges);
        const walks = buildPulseWalks(graph, 8);
        fallbackIco.dispose();
        fallbackEdges.dispose();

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
          const cy = h * 0.47;
          const radius = Math.min(w, h) * 0.34;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          const pal = getHeroPalette(themeRef.current);

          const projectVec = (v: Vec3) => {
            const rx = v.x * cosA - v.z * sinA;
            const rz = v.x * sinA + v.z * cosA;
            const scale = 2.6 / (2.6 - rz);
            return {
              px: cx + rx * radius * scale,
              py: cy + v.y * radius * scale,
              rz,
            };
          };

          // Orbital calibration ring
          ctx.strokeStyle = pal.canvasRingRgba;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(cx, cy, radius * 1.18, radius * 0.42, -0.18, 0, Math.PI * 2);
          ctx.stroke();

          // Geodesic wireframe edges
          ctx.strokeStyle = pal.canvasEdgeRgba;
          ctx.lineWidth = 1;
          for (const [ai, bi] of graph.edges) {
            const pa = projectVec(graph.vertices[ai]!);
            const pb = projectVec(graph.vertices[bi]!);
            ctx.beginPath();
            ctx.moveTo(pa.px, pa.py);
            ctx.lineTo(pb.px, pb.py);
            ctx.stroke();
          }

          // Vertex nodes
          graph.vertices.forEach((v, idx) => {
            const p = projectVec(v);
            const alpha = Math.max(0.18, (p.rz + 1) * 0.36);
            const isSig = idx % 5 === 0;
            ctx.fillStyle = isSig
              ? `rgba(${pal.canvasSignalRgb}, ${Math.min(0.92, alpha + 0.3)})`
              : `rgba(${pal.canvasNeutralRgb}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(p.px, p.py, isSig ? 2.4 : 1.5, 0, Math.PI * 2);
            ctx.fill();
          });

          // Point-to-point pulses along edges
          for (const walk of walks) {
            const seg = sampleWalkSegment(walk, graph.vertices);
            const ph = projectVec({ x: seg.hx, y: seg.hy, z: seg.hz });
            const pt = projectVec({ x: seg.tx, y: seg.ty, z: seg.tz });
            ctx.strokeStyle = pal.canvasActiveEdgeRgba;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(pt.px, pt.py);
            ctx.lineTo(ph.px, ph.py);
            ctx.stroke();

            ctx.fillStyle = `rgba(${pal.canvasSignalRgb}, 0.95)`;
            ctx.beginPath();
            ctx.arc(ph.px, ph.py, 2.5, 0, Math.PI * 2);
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
          const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
          lastTime = now;
          angle += dt * 0.14;
          for (const walk of walks) {
            walk.progress = (((walk.progress + walk.speed * dt) % 1) + 1) % 1;
          }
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

    // Pause background WebGL/Canvas rendering when skipped/offscreen or tab hidden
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
            { rootMargin: '200px', threshold: 0.01 },
          )
        : null;
    io?.observe(container);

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
      className={`hero-canvas-layer pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {/* Layer 1: Architectural 96px grid + 24px wing micro dot matrix */}
      <div className="hero-blueprint-grid absolute inset-0" aria-hidden="true" />
      <div className="hero-blueprint-dots absolute inset-0" aria-hidden="true" />

      {/* Layer 2: Geodesic Icosahedron with edge-to-edge point pulses */}
      {fallbackMode === 'static' ? (
        <svg viewBox="0 0 800 600" className="h-full w-full opacity-35" fill="none" aria-hidden="true">
          <circle cx="400" cy="280" r="190" stroke="var(--foreground)" strokeWidth="1" strokeDasharray="4 6" />
          <ellipse cx="400" cy="280" rx="240" ry="90" stroke="var(--muted-foreground)" strokeWidth="1" />
          <circle cx="520" cy="215" r="3" fill="var(--signal-live)" />
          <circle cx="295" cy="340" r="3" fill="var(--signal-live)" />
        </svg>
      ) : (
        <canvas ref={canvasRef} className="block h-full w-full" />
      )}

      {/* Layer 3: Emerald blueprint corner crosshairs & desktop coordinate annotations */}
      <div className="hidden lg:block absolute inset-0" aria-hidden="true">
        <span className="crosshair-marker absolute top-24 left-6 -translate-x-1/2 -translate-y-1/2" />
        <span className="crosshair-marker absolute top-24 right-6 translate-x-1/2 -translate-y-1/2" />
        <span className="crosshair-marker absolute bottom-28 left-6 -translate-x-1/2 translate-y-1/2" />
        <span className="crosshair-marker absolute bottom-28 right-6 translate-x-1/2 translate-y-1/2" />

        <span className="absolute bottom-32 left-12 font-mono text-[10px] tracking-[0.14em] text-[var(--muted-foreground)] opacity-75">
          P-04 // 42.18
        </span>
        <span className="absolute bottom-32 right-12 font-mono text-[10px] tracking-[0.14em] text-[var(--signal-live-ink)] opacity-75">
          MESH // P2P-SYNC
        </span>
      </div>

      {/* Layer 4: Edge fade & readable center scrim */}
      <div
        className="absolute inset-0 bg-gradient-to-b from-[var(--background)]/40 via-transparent to-[var(--background)]"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0"
        style={{ backgroundImage: 'var(--hero-center-scrim)' }}
        aria-hidden="true"
      />

      {/* Layer 5: Side-scattered short constellation dots & mouse connecting sticks */}
      <HeroMagneticParticles theme={theme} />
    </div>
  );
}
