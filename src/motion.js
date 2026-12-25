// Coordinates use image height as the unit so horizontal and vertical travel match.
export const MOTION_DEFAULTS = Object.freeze({
  displacement: 0.035, reversal: 0.55, minSpeed: 0.004,
  minIntervalMs: 25, smoothingMs: 8, identityMs: 850, gapMs: 450,
});

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });

export function palmObservation(landmarks, handedness, aspect) {
  const wrist = landmarks?.[0];
  const bases = [5, 9, 13, 17].map(i => landmarks?.[i]);
  if (!wrist || bases.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const palm = bases.reduce((a, p) => ({ x: a.x + p.x / 4, y: a.y + p.y / 4 }), { x: 0, y: 0 });
  const point = { x: (wrist.x * .3 + palm.x * .7) * aspect, y: wrist.y * .3 + palm.y * .7 };
  return { point, line: { wrist: { x: wrist.x, y: wrist.y }, palm },
    side: handedness?.categoryName?.toLowerCase(), confidence: handedness?.score ?? 0 };
}

export function createStroke() {
  return { previous: null, anchor: null, peak: null, direction: null, time: 0,
    anchorTime: 0, lastCount: -Infinity, state: 'armed', displacement: 0, velocity: 0 };
}

// Mutates one hand's state. A stroke fires once on sufficient travel, and the
// next stroke needs a real reversal. No global cooldown couples the hands.
export function updateStroke(s, raw, time, options = MOTION_DEFAULTS) {
  const c = { ...MOTION_DEFAULTS, ...options };
  if (!s.previous || time <= s.time || time - s.time > c.gapMs) {
    Object.assign(s, { previous: raw, anchor: raw, peak: raw, direction: null,
      time, anchorTime: time, state: 'armed', displacement: 0, velocity: 0 });
    return false;
  }
  const dt = time - s.time;
  const alpha = c.smoothingMs <= 0 ? 1 : 1 - Math.exp(-dt / c.smoothingMs);
  const p = { x: s.previous.x + alpha * (raw.x - s.previous.x), y: s.previous.y + alpha * (raw.y - s.previous.y) };
  s.velocity = distance(p, s.previous) * 1000 / dt;
  s.previous = p;
  s.time = time;
  if (s.state === 'waiting') {
    const progress = dot(subtract(p, s.peak), s.direction);
    if (progress > 0) s.peak = p;
    else if (-progress >= c.displacement * c.reversal) {
      s.anchor = s.peak;
      s.anchorTime = time;
      s.state = 'armed';
    }
  }
  s.displacement = distance(p, s.anchor);
  // A hand can remain still before starting a slow stroke. Do not include
  // that idle time in the stroke's average speed.
  if (s.state === 'armed' && s.displacement < c.displacement * .3) s.anchorTime = time;
  if (s.state === 'armed' && s.displacement >= c.displacement) {
    const averageSpeed = s.displacement * 1000 / Math.max(dt, time - s.anchorTime);
    if (averageSpeed >= c.minSpeed && time - s.lastCount >= c.minIntervalMs) {
      const v = subtract(p, s.anchor);
      s.direction = { x: v.x / s.displacement, y: v.y / s.displacement };
      s.peak = p;
      s.state = 'waiting';
      s.lastCount = time;
      return true;
    }
  }
  return false;
}

export function createTracker() {
  return { left: null, right: null };
}

// Match up to two observations against predicted positions. Handedness is a
// soft preference once a track exists, so labels can flicker during crossings.
export function associate(tracks, observations, time, options = MOTION_DEFAULTS) {
  const c = { ...MOTION_DEFAULTS, ...options };
  for (const side of ['left', 'right']) {
    if (tracks[side] && time - tracks[side].seen > c.identityMs) tracks[side] = null;
  }
  const candidates = observations.slice(0, 2);
  let best = { cost: Infinity, pairs: [] };
  function visit(i, used, pairs, cost) {
    if (cost >= best.cost) return;
    if (i === candidates.length) { best = { cost, pairs }; return; }
    const o = candidates[i];
    visit(i + 1, used, [...pairs, null], cost + .38);
    for (const side of ['left', 'right']) {
      if (used.has(side)) continue;
      const t = tracks[side];
      let score;
      if (t) {
        const dt = Math.min(100, Math.max(0, time - t.seen)) / 1000;
        const predicted = { x: t.point.x + t.velocity.x * dt, y: t.point.y + t.velocity.y * dt };
        score = distance(o.point, predicted);
        if (score > .36 + Math.min(.12, (time - t.seen) / 5000)) continue;
        if (o.side && o.side !== side) score += .025 * o.confidence;
      } else {
        score = o.side === side ? .035 : o.side ? .15 : .09;
      }
      const next = new Set(used); next.add(side);
      visit(i + 1, next, [...pairs, side], cost + score);
    }
  }
  visit(0, new Set(), [], 0);
  return best.pairs.flatMap((side, i) => {
    if (!side) return [];
    const o = candidates[i];
    const old = tracks[side];
    const dt = old ? (time - old.seen) / 1000 : 0;
    const velocity = dt > 0 && dt < .25 ? { x: (o.point.x - old.point.x) / dt, y: (o.point.y - old.point.y) / dt } : { x: 0, y: 0 };
    tracks[side] = { point: o.point, velocity, seen: time };
    return [{ ...o, side }];
  });
}
