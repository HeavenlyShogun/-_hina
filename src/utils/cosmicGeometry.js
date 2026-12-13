// Shared coordinate mapping for /src/assets/galaxy-background.jpg (2816 x 1536)
// Mirrors CSS `background-size: cover; background-position: center;` accurately across all viewports.

export const BG_IMAGE_WIDTH = 2816;
export const BG_IMAGE_HEIGHT = 1536;
export const BG_IMAGE_RATIO = BG_IMAGE_WIDTH / BG_IMAGE_HEIGHT;

// Normalized UV coordinates of the cosmic vinyl record center in galaxy-background.jpg
export const VINYL_CENTER_UV = Object.freeze({ u: 0.324, v: 0.244 });
export const VINYL_TILT_RAD = (-18 * Math.PI) / 180;
export const VINYL_ELLIPSE_ASPECT = 0.42;

// Luminous 5-line musical staff ribbon path from lower entry sweeping right, arcing across
// mid-upper sky, and spiraling cleanly into the cosmic vinyl record core.
export const STAFF_CONTROL_POINTS_UV = Object.freeze([
  { u: 0.50, v: 0.99 },
  { u: 0.72, v: 0.77 },
  { u: 0.805, v: 0.56 },
  { u: 0.65, v: 0.415 },
  { u: 0.455, v: 0.445 },
  { u: 0.355, v: 0.38 },
  { u: 0.324, v: 0.244 },
]);

export function mapBgImageToViewport(u, v, viewportWidth, viewportHeight) {
  const vw = Math.max(1, Number(viewportWidth) || 1);
  const vh = Math.max(1, Number(viewportHeight) || 1);
  const viewRatio = vw / vh;

  let drawW;
  let drawH;
  let offsetX = 0;
  let offsetY = 0;

  if (viewRatio > BG_IMAGE_RATIO) {
    drawW = vw;
    drawH = vw / BG_IMAGE_RATIO;
    offsetY = (vh - drawH) * 0.5;
  } else {
    drawH = vh;
    drawW = vh * BG_IMAGE_RATIO;
    offsetX = (vw - drawW) * 0.5;
  }

  return {
    x: offsetX + u * drawW,
    y: offsetY + v * drawH,
    scale: drawW / BG_IMAGE_WIDTH,
    drawW,
    drawH,
  };
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1)
    + (-p0 + p2) * t
    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/**
 * Samples a point, unit tangent (tx, ty), and perpendicular normal (nx, ny) along the
 * background artwork's glowing 5-line musical staff.
 * @param {number} t Normalized progress in [0, 1] from bottom staff entry (0) to vinyl core (1).
 * @param {number} vw Viewport width in CSS pixels.
 * @param {number} vh Viewport height in CSS pixels.
 * @param {number} laneOffset Normalized lane offset in [-1, 1] for 5-line staff ribbon spread.
 */
export function sampleStaffSpline(t, vw, vh, laneOffset = 0) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const pts = STAFF_CONTROL_POINTS_UV;
  const segmentCount = pts.length - 1;
  const scaled = clamped * segmentCount;
  const segIndex = Math.min(segmentCount - 1, Math.floor(scaled));
  const localT = scaled - segIndex;

  const p0 = pts[Math.max(0, segIndex - 1)];
  const p1 = pts[segIndex];
  const p2 = pts[Math.min(segmentCount, segIndex + 1)];
  const p3 = pts[Math.min(segmentCount, segIndex + 2)];

  const u = catmullRom(p0.u, p1.u, p2.u, p3.u, localT);
  const v = catmullRom(p0.v, p1.v, p2.v, p3.v, localT);

  // Finite-difference tangent for smooth directional alignment & 5-line ribbon normal
  const eps = 0.015;
  const isNearEnd = localT + eps > 1;
  const localT2 = isNearEnd ? Math.max(0, localT - eps) : localT + eps;
  const u2 = catmullRom(p0.u, p1.u, p2.u, p3.u, localT2);
  const v2 = catmullRom(p0.v, p1.v, p2.v, p3.v, localT2);

  const pos = mapBgImageToViewport(u, v, vw, vh);
  const other = mapBgImageToViewport(u2, v2, vw, vh);

  const dx = isNearEnd ? (pos.x - other.x) : (other.x - pos.x);
  const dy = isNearEnd ? (pos.y - other.y) : (other.y - pos.y);
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  const nx = -ty;
  const ny = tx;

  // Ribbon widens through mid-arc and smoothly narrows as particles converge into the vinyl disc
  const ribbonSpread = Math.min(vw, vh) * 0.034 * (1 - Math.pow(clamped, 1.8));
  const offsetPx = laneOffset * ribbonSpread;

  return {
    x: pos.x + nx * offsetPx,
    y: pos.y + ny * offsetPx,
    tx,
    ty,
    nx,
    ny,
    scale: pos.scale,
  };
}

/**
 * Selects a forward staff entry parameter `t` in [0.16, 0.64] that lies smoothly ahead of
 * a particle's straight-upward ascent apex (so particles never dip downward to join the staff).
 */
export function findBestStaffEntryT(apexX, apexY, vw, vh) {
  let bestT = 0.34;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= 16; i += 1) {
    const t = 0.16 + (i / 16) * 0.48;
    const pt = sampleStaffSpline(t, vw, vh, 0);
    const dx = pt.x - apexX;
    const dy = pt.y - apexY;
    // Strongly penalize staff points located below the particle's upward apex
    const downwardPenalty = dy > 24 ? dy * 3.2 : 0;
    const score = Math.hypot(dx, dy) + downwardPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestT = t;
    }
  }

  return bestT;
}

export function getVinylCenterViewport(vw, vh) {
  return mapBgImageToViewport(VINYL_CENTER_UV.u, VINYL_CENTER_UV.v, vw, vh);
}

export function dispatchCosmicDiscCardEvent(detail = {}) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent('cosmic-disc-card-event', { detail }));
  } catch {
    // Ignore in restricted environments
  }
}
