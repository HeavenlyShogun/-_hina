import React, { useEffect, useRef } from 'react';
import {
  VINYL_ELLIPSE_ASPECT,
  VINYL_TILT_RAD,
  findBestStaffEntryT,
  getVinylCenterViewport,
  sampleStaffSpline,
} from '../utils/cosmicGeometry';

const TWO_PI = Math.PI * 2;
const DPR_LIMIT = 2;
const MAX_STAR_FLARES = 38;
const MAX_STAFF_TRAILS = 145;
const MAX_GRAVITY_WAVES = 28;
const MAX_VINYL_RIPPLES = 32;
const MAX_ASTROLABE_NODES = 48;
const AMBIENT_STAR_COUNT = 54;

const KEY_HORIZONTAL_INDEX = Object.freeze({
  z: 0, x: 1, c: 2, v: 3, b: 4, n: 5, m: 6,
  a: 7, s: 8, d: 9, f: 10, g: 11, h: 12, j: 13,
  q: 14, w: 15, e: 16, r: 17, t: 18, y: 19, u: 20,
});

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function safeAlpha(value, max = 1) {
  return clamp(value, 0, max).toFixed(4);
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function cubicBezier1D(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return (
    u * u * u * p0
    + 3 * u * u * t * p1
    + 3 * u * t * t * p2
    + t * t * t * p3
  );
}

function resolvePitchNormalized(detail = {}) {
  const midi = Number(detail?.midi);
  if (Number.isFinite(midi) && midi >= 0 && midi <= 127) {
    return {
      midi: clamp(midi, 21, 108),
      norm: clamp((midi - 24) / 84, 0.04, 0.96),
    };
  }
  const freq = Number(detail?.frequency);
  if (Number.isFinite(freq) && freq > 0) {
    const derivedMidi = clamp(69 + 12 * Math.log2(freq / 440), 21, 108);
    return {
      midi: derivedMidi,
      norm: clamp((derivedMidi - 24) / 84, 0.04, 0.96),
    };
  }
  const key = String(detail?.key || '').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KEY_HORIZONTAL_INDEX, key)) {
    const idx = KEY_HORIZONTAL_INDEX[key];
    return {
      midi: 48 + Math.round((idx / 20) * 35),
      norm: 0.08 + (idx / 20) * 0.84,
    };
  }
  return { midi: 64, norm: 0.5 };
}

function getPitchPalette(midi, isPercussion) {
  if (isPercussion) {
    return {
      core: '254, 240, 138',
      glow: '244, 114, 182',
      tail: '192, 132, 252',
      register: 'percussion',
    };
  }
  if (midi < 55) {
    return {
      core: '224, 231, 255',
      glow: '139, 92, 246',
      tail: '79, 70, 229',
      register: 'low',
    };
  }
  if (midi > 76) {
    return {
      core: '254, 249, 195',
      glow: '165, 243, 252',
      tail: '56, 189, 248',
      register: 'high',
    };
  }
  return {
    core: '236, 254, 255',
    glow: '56, 189, 248',
    tail: '99, 102, 241',
    register: 'mid',
  };
}

function resolveKeyOriginPoint(key, fallbackX, fallbackY) {
  if (typeof document !== 'undefined' && key) {
    const el = document.getElementById(`key-${String(key).toLowerCase()}`);
    if (el && el.isConnected) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          x: rect.left + rect.width * 0.5,
          y: rect.top + rect.height * 0.32,
        };
      }
    }
  }
  return { x: fallbackX, y: fallbackY };
}

function createAmbientStars(width, height) {
  return Array.from({ length: AMBIENT_STAR_COUNT }, (_, idx) => ({
    x: randomBetween(0, width),
    y: randomBetween(0, height),
    baseRadius: randomBetween(0.7, 2.0),
    phase: randomBetween(0, TWO_PI),
    speed: randomBetween(0.0008, 0.0024),
    driftY: randomBetween(-0.04, -0.14),
    tint: idx % 5 === 0 ? '196, 181, 253' : idx % 3 === 0 ? '186, 230, 253' : '248, 250, 252',
  }));
}

export default function GalaxyBackground({ collapsed = false }) {
  const canvasRef = useRef(null);
  const collapsedRef = useRef(Boolean(collapsed));
  const flaresRef = useRef([]);
  const staffTrailsRef = useRef([]);
  const wavesRef = useRef([]);
  const vinylRipplesRef = useRef([]);
  const astrolabeNodesRef = useRef([]);
  const energyRef = useRef(0);
  const vinylChargeRef = useRef(0);
  const ambientStarsRef = useRef([]);

  useEffect(() => {
    collapsedRef.current = Boolean(collapsed);
  }, [collapsed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    let animationFrame = 0;
    let resizeTimer = null;
    let width = 1;
    let height = 1;
    let lastFrameAt = performance.now();

    const syncCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_LIMIT);
      const viewport = window.visualViewport;
      width = Math.ceil(viewport?.width || window.innerWidth || document.documentElement.clientWidth || 1);
      height = Math.ceil(viewport?.height || window.innerHeight || document.documentElement.clientHeight || 1);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (ambientStarsRef.current.length === 0) {
        ambientStarsRef.current = createAmbientStars(width, height);
      }
    };

    const pushVinylRipple = (now, palette, velocity = 0.9, scaleBoost = 1) => {
      vinylChargeRef.current = Math.min(1.8, vinylChargeRef.current + 0.16 * velocity * scaleBoost);
      vinylRipplesRef.current.push({
        createdAt: now,
        lifeMs: 920 * clamp(scaleBoost, 0.85, 1.45),
        maxRadius: Math.min(width, height) * 0.17 * clamp(scaleBoost, 0.85, 1.5),
        palette,
        velocity: clamp(velocity, 0.35, 1.25),
      });
      while (vinylRipplesRef.current.length > MAX_VINYL_RIPPLES) {
        vinylRipplesRef.current.shift();
      }
    };

    const handleDiscCardEvent = (event) => {
      const action = event?.detail?.action || 'extract';
      const now = performance.now();
      const palette = action === 'extract'
        ? { core: '254, 249, 195', glow: '56, 189, 248', tail: '129, 140, 248' }
        : { core: '254, 240, 138', glow: '251, 191, 36', tail: '139, 92, 246' };
      pushVinylRipple(now, palette, 1.2, 1.42);
      pushVinylRipple(now + 110, palette, 0.95, 1.15);
    };

    const spawnKeyAttack = (event) => {
      const detail = event?.detail || {};
      const { midi, norm } = resolvePitchNormalized(detail);
      const isPercussion = Boolean(detail?.isPercussion);
      const velocity = clamp(Number(detail?.velocity) || 0.84, 0.28, 1.15);
      const palette = getPitchPalette(midi, isPercussion);
      const now = performance.now();
      const isCollapsed = collapsedRef.current;

      energyRef.current = Math.min(1.6, energyRef.current + velocity * (isPercussion ? 0.32 : 0.22));

      const fallbackX = width * norm;
      const fallbackY = height * 0.93;
      const origin = resolveKeyOriginPoint(detail?.key, fallbackX, fallbackY);

      // 1. Birth of Starlight flare right at the struck key / bottom pitch horizon
      flaresRef.current.push({
        x: origin.x,
        y: origin.y,
        createdAt: now,
        lifeMs: palette.register === 'low' ? 1150 : palette.register === 'high' ? 760 : 920,
        maxRadius: (palette.register === 'low' ? 114 : palette.register === 'high' ? 68 : 88) * velocity,
        palette,
        velocity,
      });
      while (flaresRef.current.length > MAX_STAR_FLARES) {
        flaresRef.current.shift();
      }

      // 2. Low-register gravity wave OR percussion shockwave
      if (palette.register === 'low' || isPercussion) {
        wavesRef.current.push({
          x: isPercussion ? width * 0.5 + randomBetween(-width * 0.12, width * 0.12) : origin.x,
          y: isPercussion ? height * 0.54 : origin.y,
          createdAt: now,
          lifeMs: isPercussion ? 880 : 1480,
          maxRadius: isPercussion
            ? Math.min(width, height) * (0.2 + velocity * 0.15)
            : Math.min(width, height) * (0.24 + velocity * 0.13),
          isPercussion,
          palette,
          velocity,
        });
        while (wavesRef.current.length > MAX_GRAVITY_WAVES) {
          wavesRef.current.shift();
        }
      }

      // 3. C1-Continuous 4-Stage Trajectory:
      //    Stage 1 (p: 0.00 -> 0.36): Pure vertical straight-up ascent from the key (like classic starlight beams)
      //    Stage 2 (p: 0.36 -> 0.58): Smooth tangential Cubic Bezier bend onto the nearest forward point on the 5-line staff
      //    Stage 3 (p: 0.58 -> 0.84): Glide smoothly along the glowing musical staff trajectory toward the vinyl record
      //    Stage 4 (p: 0.84 -> 1.00): Spiral into the tilted vinyl groove and absorb into the center!
      if (!prefersReducedMotion) {
        const count = isPercussion ? 2 : palette.register === 'high' ? 3 : 2;
        for (let i = 0; i < count; i += 1) {
          const pitchLane = clamp((norm - 0.5) * 1.9 + randomBetween(-0.18, 0.18), -1, 1);
          const durationMs = isPercussion
            ? randomBetween(2050, 2450)
            : palette.register === 'high'
              ? randomBetween(2150, 2600)
              : palette.register === 'low'
                ? randomBetween(2750, 3250)
                : randomBetween(2400, 2850);

          // Distinct straight-upward ascent height before bending onto the musical staff
          const riseHeight = palette.register === 'high'
            ? height * randomBetween(0.24, 0.34)
            : palette.register === 'low'
              ? height * randomBetween(0.16, 0.24)
              : height * randomBetween(0.20, 0.29);

          const startX = origin.x + randomBetween(-10, 10) * (i === 0 ? 0.2 : 1);
          const startY = origin.y + randomBetween(-5, 5);
          const apexX = startX + randomBetween(-6, 6);
          const apexY = Math.max(height * 0.34, startY - riseHeight);
          const entryStaffT = findBestStaffEntryT(apexX, apexY, width, height);

          staffTrailsRef.current.push({
            startX,
            startY,
            apexX,
            apexY,
            entryStaffT,
            wobblePhase: randomBetween(0, TWO_PI),
            wobbleAmp: palette.register === 'low' ? 3.2 : 1.6,
            createdAt: now + i * 38,
            durationMs,
            laneOffset: pitchLane,
            size: (palette.register === 'low' ? randomBetween(2.8, 4.2) : palette.register === 'high' ? randomBetween(1.4, 2.3) : randomBetween(2.0, 3.1)),
            spiralTurns: randomBetween(1.1, 1.7),
            spiralDir: i % 2 === 0 ? 1 : -1,
            palette,
            velocity,
            history: [],
            absorbed: false,
          });
        }
        while (staffTrailsRef.current.length > MAX_STAFF_TRAILS) {
          staffTrailsRef.current.shift();
        }
      } else {
        pushVinylRipple(now, palette, velocity * 0.75, 0.9);
      }

      // 4. Zen/Collapsed Digital Astrolabe constellation node
      if (isCollapsed) {
        const astrolabeY = height * (0.76 - norm * 0.52) + randomBetween(-height * 0.06, height * 0.06);
        const astrolabeX = width * (0.12 + norm * 0.76) + randomBetween(-22, 22);
        astrolabeNodesRef.current.push({
          x: astrolabeX,
          y: astrolabeY,
          vx: randomBetween(-0.2, 0.2),
          vy: randomBetween(-0.48, -0.14),
          radius: isPercussion ? 4.2 : 2.5 + velocity * 2.1,
          createdAt: now,
          lifeMs: 2300,
          twinklePhase: randomBetween(0, TWO_PI),
          palette,
        });
        while (astrolabeNodesRef.current.length > MAX_ASTROLABE_NODES) {
          astrolabeNodesRef.current.shift();
        }
      }
    };

    const drawVinylAuraAndGrooves = (now, vinylCenter, charge, isCollapsed) => {
      const baseRadius = Math.max(24, Math.min(width, height) * 0.115);
      const glowAlpha = clamp(0.12 + charge * 0.28 + (isCollapsed ? 0.08 : 0), 0, 0.65);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.translate(vinylCenter.x, vinylCenter.y);
      ctx.rotate(VINYL_TILT_RAD);

      const coreRadius = Math.max(12, baseRadius * (0.9 + charge * 0.35));
      const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreRadius);
      coreGrad.addColorStop(0, `rgba(254, 249, 195, ${safeAlpha(glowAlpha * 0.95)})`);
      coreGrad.addColorStop(0.35, `rgba(125, 211, 252, ${safeAlpha(glowAlpha * 0.5)})`);
      coreGrad.addColorStop(0.75, `rgba(139, 92, 246, ${safeAlpha(glowAlpha * 0.18)})`);
      coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.save();
      ctx.scale(1, VINYL_ELLIPSE_ASPECT + 0.12);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, coreRadius, 0, TWO_PI);
      ctx.fill();
      ctx.restore();

      const grooveOpacity = clamp(0.08 + charge * 0.24, 0.06, 0.42);
      [0.58, 0.88, 1.18].forEach((mult, idx) => {
        ctx.save();
        ctx.scale(1, VINYL_ELLIPSE_ASPECT);
        ctx.rotate((idx % 2 === 0 ? 1 : -1) * now * (0.00028 + charge * 0.00025));
        ctx.strokeStyle = idx === 0
          ? `rgba(254, 240, 138, ${safeAlpha(grooveOpacity)})`
          : `rgba(125, 211, 252, ${safeAlpha(grooveOpacity * 0.85)})`;
        ctx.lineWidth = idx === 1 ? 1.2 : 0.9;
        ctx.setLineDash(idx === 1 ? [14, 18] : [5, 16]);
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, baseRadius * mult), 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
      });

      const ripples = vinylRipplesRef.current;
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const ripple = ripples[i];
        const rawProgress = (now - ripple.createdAt) / Math.max(1, ripple.lifeMs);
        if (rawProgress < 0) continue;
        if (rawProgress >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        const progress = clamp(rawProgress, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 2.5);
        const radius = Math.max(4, 10 + eased * ripple.maxRadius);
        const alpha = (1 - progress) * 0.62 * ripple.velocity;

        ctx.save();
        ctx.scale(1, VINYL_ELLIPSE_ASPECT);
        ctx.strokeStyle = `rgba(${ripple.palette.core}, ${safeAlpha(alpha)})`;
        ctx.lineWidth = Math.max(0.7, 2.4 * (1 - progress * 0.6));
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TWO_PI);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${ripple.palette.glow}, ${safeAlpha(alpha * 0.6)})`;
        ctx.lineWidth = Math.max(0.5, 4.2 * (1 - progress * 0.7));
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.92, 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    };

    const drawDigitalAstrolabe = (now, energy, isCollapsed) => {
      if (!isCollapsed) return;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const minDim = Math.min(width, height);
      const baseOpacity = 0.11 + energy * 0.12;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.translate(cx, cy);

      const breathe = 1 + Math.sin(now * 0.0012) * 0.018 + energy * 0.04;
      [minDim * 0.21, minDim * 0.34].forEach((r, index) => {
        ctx.save();
        ctx.rotate((index % 2 === 0 ? 1 : -1) * now * (0.00008 + index * 0.00003));
        ctx.strokeStyle = index === 0
          ? `rgba(125, 211, 252, ${safeAlpha(baseOpacity * 0.85)})`
          : `rgba(167, 139, 250, ${safeAlpha(baseOpacity * 0.6)})`;
        ctx.lineWidth = 1.0;
        ctx.setLineDash([6, 12]);
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(1, r * breathe), 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
      });

      ctx.restore();
    };

    const renderFrame = (frameNow) => {
      const now = Number.isFinite(frameNow) ? frameNow : performance.now();
      const dt = clamp(now - lastFrameAt, 8, 48) / 16.667;
      lastFrameAt = now;
      const isCollapsed = collapsedRef.current;

      energyRef.current *= Math.pow(0.955, dt);
      if (!Number.isFinite(energyRef.current) || energyRef.current < 0.002) {
        energyRef.current = 0;
      }

      vinylChargeRef.current *= Math.pow(0.965, dt);
      if (!Number.isFinite(vinylChargeRef.current) || vinylChargeRef.current < 0.002) {
        vinylChargeRef.current = 0;
      }

      ctx.clearRect(0, 0, width, height);

      const vinylCenter = getVinylCenterViewport(width, height);

      // 1. Ambient twinkling starlight
      const ambientStars = ambientStarsRef.current;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < ambientStars.length; i += 1) {
        const star = ambientStars[i];
        if (!prefersReducedMotion) {
          star.y += star.driftY * dt * (1 + energyRef.current * 2.0);
          if (star.y < -4) {
            star.y = height + 4;
            star.x = randomBetween(0, width);
          }
        }
        const twinkle = 0.45 + 0.55 * Math.sin(now * star.speed + star.phase);
        const alpha = twinkle * ((isCollapsed ? 0.5 : 0.26) + energyRef.current * 0.25);
        const radius = Math.max(0.5, star.baseRadius * (1 + energyRef.current * 0.3));
        ctx.fillStyle = `rgba(${star.tint}, ${safeAlpha(alpha, 0.92)})`;
        ctx.beginPath();
        ctx.arc(star.x, star.y, radius, 0, TWO_PI);
        ctx.fill();
      }
      ctx.restore();

      // 2. Cosmic Vinyl Record Aura, Rotating Grooves & Absorption Ripples
      drawVinylAuraAndGrooves(now, vinylCenter, vinylChargeRef.current, isCollapsed);

      // 3. Collapsed / Zen-mode Digital Astrolabe rings
      drawDigitalAstrolabe(now, energyRef.current, isCollapsed);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      // 4. Gravity waves & percussion shockwaves
      const waves = wavesRef.current;
      for (let i = waves.length - 1; i >= 0; i -= 1) {
        const wave = waves[i];
        const rawProgress = (now - wave.createdAt) / Math.max(1, wave.lifeMs);
        if (rawProgress < 0) continue;
        if (rawProgress >= 1) {
          waves.splice(i, 1);
          continue;
        }
        const progress = clamp(rawProgress, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 2.4);
        const radius = Math.max(2, 14 + eased * wave.maxRadius);
        const alpha = (1 - progress) * (wave.isPercussion ? 0.34 : 0.42) * wave.velocity;

        ctx.save();
        ctx.translate(wave.x, wave.y);
        if (!wave.isPercussion) {
          ctx.scale(1.55, 0.52);
        }
        const ringGrad = ctx.createRadialGradient(0, 0, radius * 0.55, 0, 0, radius);
        ringGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
        ringGrad.addColorStop(0.75, `rgba(${wave.palette.glow}, ${safeAlpha(alpha * 0.65)})`);
        ringGrad.addColorStop(0.92, `rgba(${wave.palette.core}, ${safeAlpha(alpha)})`);
        ringGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = wave.isPercussion ? 2.2 : 3.2 * (1 - progress * 0.5);
        ctx.beginPath();
        ctx.arc(0, 0, radius, wave.isPercussion ? 0 : Math.PI, TWO_PI);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Birth of Starlight key flares
      const flares = flaresRef.current;
      for (let i = flares.length - 1; i >= 0; i -= 1) {
        const flare = flares[i];
        const rawProgress = (now - flare.createdAt) / Math.max(1, flare.lifeMs);
        if (rawProgress < 0) continue;
        if (rawProgress >= 1) {
          flares.splice(i, 1);
          continue;
        }
        const progress = clamp(rawProgress, 0, 1);
        const easeOut = 1 - Math.pow(1 - progress, 3);
        const radius = Math.max(2, 12 + easeOut * flare.maxRadius);
        const alpha = Math.pow(1 - progress, 1.4) * 0.85;

        const halo = ctx.createRadialGradient(flare.x, flare.y, 0, flare.x, flare.y, radius);
        halo.addColorStop(0, `rgba(${flare.palette.core}, ${safeAlpha(alpha)})`);
        halo.addColorStop(0.28, `rgba(${flare.palette.glow}, ${safeAlpha(alpha * 0.58)})`);
        halo.addColorStop(0.68, `rgba(${flare.palette.tail}, ${safeAlpha(alpha * 0.18)})`);
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(flare.x, flare.y, radius, 0, TWO_PI);
        ctx.fill();

        if (progress < 0.45) {
          const spikeAlpha = (1 - progress / 0.45) * 0.88;
          const spikeLen = radius * 0.5;
          ctx.strokeStyle = `rgba(${flare.palette.core}, ${safeAlpha(spikeAlpha)})`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(flare.x - spikeLen, flare.y);
          ctx.lineTo(flare.x + spikeLen, flare.y);
          ctx.moveTo(flare.x, flare.y - spikeLen * 0.85);
          ctx.lineTo(flare.x, flare.y + spikeLen * 0.4);
          ctx.stroke();
        }
      }

      // 6. C1-Continuous 4-Stage Starlight Trails:
      //    [0.00..0.36] Straight upward float -> [0.36..0.58] Cubic Bezier curve into staff ->
      //    [0.58..0.84] Glide along musical staff -> [0.84..1.00] Spiral into vinyl record center
      const trails = staffTrailsRef.current;
      const vinylSpiralRadiusBase = Math.min(width, height) * 0.085;
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        const trail = trails[i];
        const rawProgress = (now - trail.createdAt) / Math.max(1, trail.durationMs);
        if (rawProgress < 0) continue;

        if (rawProgress >= 1) {
          if (!trail.absorbed) {
            trail.absorbed = true;
            pushVinylRipple(now, trail.palette, trail.velocity * 0.72, 0.82);
          }
          trails.splice(i, 1);
          continue;
        }

        const p = clamp(rawProgress, 0, 1);
        let x;
        let y;

        if (p <= 0.36) {
          // Stage 1: Crisp straight upward ascent from the key
          const t1 = clamp(p / 0.36, 0, 1);
          const easedUp = 1 - Math.pow(1 - t1, 1.45);
          x = trail.startX
            + (trail.apexX - trail.startX) * t1
            + Math.sin(trail.wobblePhase + t1 * Math.PI * 2) * trail.wobbleAmp * (1 - t1 * 0.5);
          y = trail.startY + (trail.apexY - trail.startY) * easedUp;
        } else if (p <= 0.58) {
          // Stage 2: Smooth C1 Cubic Bezier bend from straight-up velocity onto the musical staff
          const t2 = clamp((p - 0.36) / 0.22, 0, 1);
          const entryPt = sampleStaffSpline(trail.entryStaffT, width, height, trail.laneOffset);
          const span = Math.max(40, Math.hypot(entryPt.x - trail.apexX, entryPt.y - trail.apexY));
          const c1Lift = Math.min(height * 0.14, span * 0.42);
          const c2Pull = Math.min(width * 0.14, span * 0.38);

          const b1x = trail.apexX;
          const b1y = trail.apexY - c1Lift;
          const b2x = entryPt.x - entryPt.tx * c2Pull;
          const b2y = entryPt.y - entryPt.ty * c2Pull;

          x = cubicBezier1D(trail.apexX, b1x, b2x, entryPt.x, t2);
          y = cubicBezier1D(trail.apexY, b1y, b2y, entryPt.y, t2);
        } else {
          // Stage 3 & 4: Glide along glowing 5-line musical staff -> spiral into vinyl center
          const staffPhase = clamp((p - 0.58) / 0.34, 0, 1);
          const staffT = trail.entryStaffT + (1 - trail.entryStaffT) * staffPhase;
          const splinePos = sampleStaffSpline(staffT, width, height, trail.laneOffset);
          x = splinePos.x;
          y = splinePos.y;

          if (p > 0.84) {
            const sp = clamp((p - 0.84) / 0.16, 0, 1);
            const orbitRadius = vinylSpiralRadiusBase * (1 - sp) * 0.62;
            const angle = sp * TWO_PI * trail.spiralTurns * trail.spiralDir;
            const localX = Math.cos(angle) * orbitRadius;
            const localY = Math.sin(angle) * orbitRadius * VINYL_ELLIPSE_ASPECT;
            const cosR = Math.cos(VINYL_TILT_RAD);
            const sinR = Math.sin(VINYL_TILT_RAD);
            const spiralX = vinylCenter.x + localX * cosR - localY * sinR;
            const spiralY = vinylCenter.y + localX * sinR + localY * cosR;
            const blendSpiral = smoothstep(sp);
            x = x + (spiralX - x) * blendSpiral;
            y = y + (spiralY - y) * blendSpiral;
          }
        }

        trail.history.push({ x, y });
        if (trail.history.length > 18) {
          trail.history.shift();
        }

        const fadeIn = Math.min(1, p * 10);
        const fadeOut = p > 0.88 ? 1 - (p - 0.88) / 0.12 : 1;
        const alpha = clamp(fadeIn * fadeOut * 0.94, 0, 0.94);

        if (trail.history.length >= 2) {
          const tailStart = trail.history[0];
          const head = trail.history[trail.history.length - 1];
          const grad = ctx.createLinearGradient(head.x, head.y, tailStart.x, tailStart.y);
          grad.addColorStop(0, `rgba(${trail.palette.core}, ${safeAlpha(alpha)})`);
          grad.addColorStop(0.38, `rgba(${trail.palette.glow}, ${safeAlpha(alpha * 0.64)})`);
          grad.addColorStop(1, `rgba(${trail.palette.tail}, 0)`);

          ctx.strokeStyle = grad;
          ctx.lineWidth = Math.max(0.7, trail.size * (0.72 + fadeOut * 0.45));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(tailStart.x, tailStart.y);
          for (let h = 1; h < trail.history.length; h += 1) {
            ctx.lineTo(trail.history[h].x, trail.history[h].y);
          }
          ctx.stroke();
        }

        const headRadius = Math.max(1.2, trail.size * 3.7);
        const headGlow = ctx.createRadialGradient(x, y, 0, x, y, headRadius);
        headGlow.addColorStop(0, `rgba(${trail.palette.core}, ${safeAlpha(alpha)})`);
        headGlow.addColorStop(0.42, `rgba(${trail.palette.glow}, ${safeAlpha(alpha * 0.48)})`);
        headGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = headGlow;
        ctx.beginPath();
        ctx.arc(x, y, headRadius, 0, TWO_PI);
        ctx.fill();
      }

      // 7. Collapsed / Zen-mode Constellation Nodes & Filaments
      const nodes = astrolabeNodesRef.current;
      const aliveNodes = [];
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const node = nodes[i];
        const rawProgress = (now - node.createdAt) / Math.max(1, node.lifeMs);
        if (rawProgress < 0) continue;
        if (rawProgress >= 1) {
          nodes.splice(i, 1);
          continue;
        }
        const progress = clamp(rawProgress, 0, 1);
        if (!prefersReducedMotion) {
          node.x += node.vx * dt;
          node.y += node.vy * dt;
        }
        const twinkle = 0.65 + 0.35 * Math.sin(now * 0.008 + node.twinklePhase);
        const fadeIn = Math.min(1, progress * 6);
        const fadeOut = 1 - Math.pow(progress, 1.5);
        const alpha = clamp(fadeIn * fadeOut * twinkle * (isCollapsed ? 0.92 : 0.36), 0, 1);
        aliveNodes.push({ node, alpha });

        const glowR = Math.max(1, node.radius * (isCollapsed ? 4.8 : 3.0));
        const nGlow = ctx.createRadialGradient(node.x, node.y, 0, node.x, node.y, glowR);
        nGlow.addColorStop(0, `rgba(${node.palette.core}, ${safeAlpha(alpha)})`);
        nGlow.addColorStop(0.35, `rgba(${node.palette.glow}, ${safeAlpha(alpha * 0.55)})`);
        nGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = nGlow;
        ctx.beginPath();
        ctx.arc(node.x, node.y, glowR, 0, TWO_PI);
        ctx.fill();
      }

      if (isCollapsed && aliveNodes.length > 1) {
        const maxDist = Math.max(1, Math.min(width, height) * 0.24);
        ctx.lineWidth = 0.9;
        for (let i = 0; i < aliveNodes.length; i += 1) {
          for (let j = i + 1; j < aliveNodes.length; j += 1) {
            const a = aliveNodes[i];
            const b = aliveNodes[j];
            const dist = Math.hypot(a.node.x - b.node.x, a.node.y - b.node.y);
            if (dist < maxDist) {
              const lineAlpha = (1 - dist / maxDist) * Math.min(a.alpha, b.alpha) * 0.4;
              ctx.strokeStyle = `rgba(165, 243, 252, ${safeAlpha(lineAlpha)})`;
              ctx.beginPath();
              ctx.moveTo(a.node.x, a.node.y);
              ctx.lineTo(b.node.x, b.node.y);
              ctx.stroke();
            }
          }
        }
      }

      ctx.restore();
      animationFrame = window.requestAnimationFrame(renderFrame);
    };

    const handleResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        syncCanvasSize();
        ambientStarsRef.current = createAmbientStars(width, height);
      }, 150);
    };

    syncCanvasSize();
    animationFrame = window.requestAnimationFrame(renderFrame);

    window.addEventListener('piano-key-attack', spawnKeyAttack);
    window.addEventListener('cosmic-disc-card-event', handleDiscCardEvent);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.clearTimeout(resizeTimer);
      window.removeEventListener('piano-key-attack', spawnKeyAttack);
      window.removeEventListener('cosmic-disc-card-event', handleDiscCardEvent);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-0"
      aria-hidden="true"
    />
  );
}
