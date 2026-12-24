// Canvas fractions; y grows downward so positive winding is clockwise.
const margin = 0.30, spanMs = 850, gapMs = 150, cooldownMs = 2500;
const axes = [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]];

// Four distinct legs. Reversing by less than one leg does not count.
function shake(points, amplitude) {
  for (const [dx, dy] of axes) {
    let sign = 0, legs = 0, lo = Infinity, hi = -Infinity, tip = 0;
    for (const p of points) {
      const v = p.x * dx + p.y * dy;
      if (!sign) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        if (hi - lo < amplitude) continue;
        sign = v === hi ? 1 : -1;
        tip = v;
        legs = 1;
      } else if ((v - tip) * sign > 0) {
        tip = v;
      } else if ((tip - v) * sign >= amplitude) {
        sign = -sign;
        tip = v;
        if (++legs === 4) return true;
      }
    }
  }
  return false;
}

// Check a suffix of the path so an approach stroke need not start on the ring.
// Use its own bounding box, not the character's face or the center of the canvas.
function circle(points, diameter, speed) {
  const end = points.at(-1);
  let left = end.x, right = end.x, top = end.y, bottom = end.y;
  for (let i = points.length - 2; i >= 0; i--) {
    const start = points[i];
    left = Math.min(left, start.x);
    right = Math.max(right, start.x);
    top = Math.min(top, start.y);
    bottom = Math.max(bottom, start.y);
    if (points.length - i < 7) continue;
    const rx = (right - left) / 2, ry = (bottom - top) / 2;
    const long = Math.max(rx, ry), short = Math.min(rx, ry);
    if (long * 2 < diameter || short < long * .48) continue;
    if (Math.PI * (rx + ry) < speed * (end.t - start.t) / 1000) continue;
    if (Math.hypot((start.x - end.x) / rx, (start.y - end.y) / ry) > .85) continue;
    const cx = left + rx, cy = top + ry;
    let sweep = 0, absolute = 0, px = 0, py = 0, ring = true;
    for (let j = i; j < points.length; j++) {
      const x = (points[j].x - cx) / rx, y = (points[j].y - cy) / ry;
      const r2 = x * x + y * y;
      if (r2 < .28 || r2 > 1.85) { ring = false; break; }
      if (j > i) {
        const angle = Math.atan2(px * y - py * x, px * x + py * y);
        if (Math.abs(angle) > 1.68) { ring = false; break; }
        sweep += angle;
        absolute += Math.abs(angle);
      }
      px = x;
      py = y;
    }
    if (ring && Math.abs(sweep) >= 1.75 * Math.PI && Math.abs(sweep) >= .85 * absolute)
      return Math.sign(sweep);
  }
  return 0;
}

export function createExcitement() {
  const points = [];
  let direction = 0, until = -Infinity, priorSize = 0;
  return {
    get direction() { return direction; },
    reset() {
      points.length = 0;
      until = -Infinity;
      direction = priorSize = 0;
    },
    sample(x, y, size, t, blocked = false) {
      if (blocked || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t) ||
          !Number.isFinite(size) || size <= 0 || t < until ||
          x < -margin || y < -margin || x > 1 + margin || y > 1 + margin) {
        points.length = 0;
        return false;
      }
      const prev = points.at(-1);
      const dt = prev ? t - prev.t : 0;
      const d = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;
      if (size !== priorSize || dt > gapMs || dt < 0 || d > .82 || (d > .22 && d > .017 * dt))
        points.length = 0;
      else if (prev && (dt < 8 || d < Math.max(.018, 3 / size))) return false;
      priorSize = size;
      while (points.length && t - points[0].t > spanMs) points.shift();
      // At most 107 points fit in the time window at an 8 ms sampling floor.
      points.push({ x, y, t });
      if (points.length < 7) return false;
      const amplitude = Math.max(.145, 19 / size);
      const winding = circle(points, amplitude, Math.max(1.05, 150 / size));
      if (!winding && !shake(points, amplitude)) return false;
      direction = winding;
      until = t + cooldownMs;
      points.length = 0;
      return true;
    }
  };
}
