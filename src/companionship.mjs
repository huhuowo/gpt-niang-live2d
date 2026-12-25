import { gestureDuration } from './attention.mjs';

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const ease = v => { const t = clamp(v); return t * t * (3 - 2 * t); };
const pulse = (age, attack, hold, end) => ease(age / attack) * ease((end - age) / (end - hold));
const off = -Infinity;

// The original pose owns pitch and yaw. Secondary motion only uses travel
// available inside the wing margins, and never pushes an iris past its limit.
function lean(p, strength, x, y, roll) {
  p.ParamBodyPosX = clamp((p.ParamBodyPosX ?? 0) + x * strength, -.26, .26);
  p.ParamBodyPosY = clamp((p.ParamBodyPosY ?? 0) + y * strength, -.39, .39);
  p.ParamAngleZ = clamp((p.ParamAngleZ ?? 0) + roll * strength, -12, 12);
}
function look(p, x, y) {
  p.ParamEyeBallX = clamp((p.ParamEyeBallX ?? 0) + x, -1, 1);
  p.ParamEyeBallY = clamp((p.ParamEyeBallY ?? 0) + y, -1, 1);
}
function meetEyes(p, weight) {
  look(p, -(p.ParamEyeBallX ?? 0) * weight, (.1 - (p.ParamEyeBallY ?? 0)) * weight);
}

// Ephemeral, local to a single player. No timers, stored history or notifications.
// update runs after gaze and sway, before the existing interruption blend.
export function createCompanionship(random = Math.random) {
  let last, distance, movedAt, approach, noticed, hover, left, peekLeft, teased;
  let contact, kind, familiarity, repeats, chase, held, side, burst, sparkle, waking;
  let invitation, nextInvite, inviteSide, preview;
  let stillAt, restU, restV, fadeAt, finishRub;

  function quiet() {
    noticed = hover = left = contact = chase = burst = waking = invitation = stillAt = off;
    distance = Infinity;
    movedAt = off;
    approach = 0;
    held = preview = finishRub = false;
    nextInvite = null;
  }
  function reset() {
    quiet();
    last = off;
    teased = familiarity = repeats = 0;
    side = 1;
  }
  reset();

  function decay(now) {
    const elapsed = Math.max(0, now - last);
    if (elapsed > 0) {
      if (teased) teased *= Math.exp(-elapsed / 24000);
      if (familiarity) familiarity *= Math.exp(-elapsed / 38000);
      if (repeats) repeats *= Math.exp(-elapsed / 5500);
    }
    last = now;
  }

  function event(name, now) {
    decay(now);
    if (name === 'invite') {
      if (now - contact < 2400 || now - chase < 680 || now - waking < 1140 ||
          now - burst < (sparkle ? 3280 : 1340)) return;
      invitation = now;
      stillAt = off;
      nextInvite = Infinity;
      inviteSide = side;
      preview = true;
      return;
    }
    if (name === 'release') {
      if (now - contact < 3100 && chase === off) chase = now;
      return;
    }
    if (name === 'shake' && sparkle && now - burst < 2100) return;
    if (!['pat', 'rub', 'shake', 'stars', 'wake'].includes(name)) return;
    const previous = contact;
    quiet();
    if (name === 'wake') waking = now;
    else if (name === 'pat' || name === 'rub') {
      repeats = name === 'pat' && kind === name && now - previous < 2200 ? repeats + 1 : 0;
      familiarity = clamp(familiarity + (name === 'rub' ? .49 : .27));
      teased *= .32;
      contact = now;
      kind = name;
      finishRub = name === 'rub';
    } else {
      burst = now;
      sparkle = name === 'stars';
    }
  }

  // One glance per visit to either wing. Waiting for the pointer to settle
  // has no frame-rate cost. A moving pointer takes back the gaze in 180 ms.
  function beside(p, now, cursor, nearby, strength) {
    if (stillAt === Infinity) {
      if (!nearby) stillAt = off;
      return 0;
    }
    const { u, v } = cursor;
    const byWing = nearby && Math.abs(u - .5) >= .24 && v > .04 && v < .88;
    const moved = !byWing || Math.abs(u - restU) > .018 || Math.abs(v - restV) > .018;
    const t = now - stillAt - 900;
    if (stillAt === off || t < 0 || (fadeAt === off && moved)) {
      if (!byWing) stillAt = off;
      else if (stillAt === off || moved) {
        stillAt = now;
        restU = u; restV = v;
        fadeAt = off;
      }
      return 0;
    }
    if (fadeAt === off) fadeAt = Infinity;
    if (moved && fadeAt === Infinity) fadeAt = now + 180;
    const remaining = Math.min(1540 - t, fadeAt - now);
    if (remaining <= 0) {
      stillAt = nearby ? Infinity : off;
      return 0;
    }
    const fade = ease((fadeAt - now) / 180);
    const shift = pulse(t - 170, 385, 760, 1370) * fade;
    const smile = pulse(t - 330, 210, 595, 1080) * fade;
    const dir = restU < .5 ? -1 : 1;
    meetEyes(p, .94 * pulse(t, 275, 890, 1540) * fade);
    lean(p, strength, -.065 * dir * shift, .055 * shift, -3.6 * dir * shift);
    p.ParamMouthForm = .52 * smile;
    p.ParamBrowLY = .22 * shift;
    p.ParamBrowRY = .12 * shift;
    return Math.ceil(remaining);
  }

  function update(action, {
    now, dt = 1 / 60, state = 'idle', gesture, age = Infinity, starAge = Infinity, acting,
    cursor = {}, features = {}, scripted, busy, drowsiness = 0,
  }) {
    decay(now);
    if (state !== 'idle' || acting) { quiet(); return 0; }
    const p = action.pose;
    const follow = features.followMouse !== false;
    const strength = clamp(features.followStrength ?? 1, 0, 1.2);
    const touching = gesture && age < gestureDuration(gesture);
    const head = follow && features.rub !== false && !cursor.blocked && !!cursor.head;
    if (touching && gesture !== 'rub' && gesture !== 'pat') { quiet(); return 0; }
    if (features[kind === 'rub' ? 'rub' : 'touch'] === false) {
      contact = chase = off;
      held = finishRub = false;
    }
    if (sparkle ? features.stars === false : !follow) burst = off;
    if (!follow || cursor.blocked) chase = off;
    if (features.naps === false) waking = off;
    const sleepiness = features.naps === false ? 0 : clamp(drowsiness);
    if (busy || cursor.blocked || scripted || starAge < 2100) finishRub = false;
    const t = now - contact;
    const fresh = t < 3100;
    if (fresh && !head && held && chase === off && follow && !cursor.blocked && features.rub !== false) {
      chase = now;
    }
    if (!head) held = false;
    else if (t < (kind === 'rub' ? 2400 : 1690) && chase === off) held = true;
    if ((chase === off || chase === now) && follow && Math.abs(cursor.x) > .04) side = Math.sign(cursor.x);
    if (starAge < 2100 || (touching && gesture !== kind)) {
      hover = noticed = invitation = stillAt = off;
      preview = false;
      return 0;
    }

    // Let the native touch own the blink. Repeated strokes elicit a small
    // counter-movement; rapid taps become a half-hearted acknowledgement.
    const duration = kind === 'rub' ? 2400 : 1690;
    if (t < duration || now - chase < 680) {
      const w = pulse(t, 290, duration - 690, duration);
      const bored = clamp(repeats * .38);
      const delight = w * familiarity * (1 - .78 * bored);
      const nuzzle = Math.sin((t - 260) * .0046) * delight;
      const trail = pulse(now - chase, 145, 240, 680);
      if (trail) {
        look(p, .17 * side * trail, .09 * trail);
      }
      lean(p, strength, .097 * nuzzle + .06 * side * trail, .125 * delight, 4.2 * nuzzle + 1.8 * side * trail);
      p.ParamCheek = .63 * delight;
      // Use the last part of the existing stroke, as the native blink opens.
      // A second, smaller dip appears only after affectionate repeat visits.
      if (finishRub && t >= 1580 && t < duration) {
        const a = t - 1580;
        const warmth = clamp((familiarity - .53) / .32);
        const smile = pulse(a, 220, 490, 820);
        const nod = pulse(a - 165, 160, 190, 450) + .55 * warmth * pulse(a - 510, 115, 130, 310);
        if (chase === off) meetEyes(p, .86 * smile);
        lean(p, strength, 0, -.11 * nod, -2.1 * side * nod);
        p.ParamMouthForm = Math.max(p.ParamMouthForm ?? 0, (.4 + .22 * warmth) * smile);
        p.ParamEyeLOpen = Math.min(p.ParamEyeLOpen ?? 1, 1 - .44 * nod);
        p.ParamEyeROpen = Math.min(p.ParamEyeROpen ?? 1, 1 - .44 * nod);
      }
      if (touching && bored) {
        const amount = .65 * bored * w;
        p.ParamMouthForm = (p.ParamMouthForm ?? 0) * (1 - amount);
        const lid = p.ParamEyeLOpen ?? 1;
        p.ParamEyeLOpen = p.ParamEyeROpen = lid + (1 - lid) * .52 * amount;
        p.ParamEyeLSmile = p.ParamEyeRSmile = (p.ParamEyeLSmile ?? 0) * (1 - amount);
      }
      return Math.ceil(Math.max(duration - t, 680 - (now - chase)));
    }
    if (touching) return 0;
    if (now - waking < 1140) {
      const a = now - waking;
      p.ParamEyeLOpen = ease(a / 380);
      p.ParamEyeROpen = ease((a - 280) / 450);
      const nod = 1 - ease((a - 195) / 945);
      lean(p, strength, 0, -.075 * nod, -4 * nod);
      action.y = (action.y ?? 0) * (1 - nod) - .38 * nod;
      return Math.ceil(1140 - a);
    }

    // Shake energy settles after the spring or the starry-eyed gesture.
    const after = now - burst - (sparkle ? 2100 : 160);
    if (!busy && after >= 0 && after < 1180) {
      const w = pulse(after, 145, 300, 1180);
      const rock = Math.sin(after * .008) * w;
      lean(p, strength, .038 * rock, .066 * w, 2.4 * rock);
      p.ParamMouthForm = .59 * w;
      p.ParamMouthOpenY = .15 * w;
      p.ParamCheek = .32 * w;
      return Math.ceil(1180 - after);
    }
    if (busy || cursor.blocked) {
      hover = noticed = burst = invitation = stillAt = off;
      preview = false;
      distance = Infinity;
      approach = 0;
      return 0;
    }
    const nearby = follow && (cursor.near || cursor.inside || head);
    const canMeet = follow && !head && !scripted && !preview && features.glances !== false && sleepiness <= .35;
    if (!canMeet) stillAt = off;
    if (nearby && !held && Number.isFinite(cursor.u) && Number.isFinite(cursor.v)) {
      const d = Math.hypot(cursor.u - .5, cursor.v - .2);
      // Mouse samples and rendering use different clocks. Ignore duplicate
      // frames without mistaking a teleport or a long pause for a slow approach.
      if (d !== distance) {
        const seconds = Math.max((now - movedAt) / 1000, dt);
        const speed = (distance - d) / seconds;
        if (seconds <= .12 && speed > .035 && speed < 1.45) approach += seconds;
        else approach = 0;
        if (approach >= .125 && now - noticed > 2200) noticed = now;
        distance = d;
        movedAt = now;
      }
    } else { approach = 0; distance = Infinity; }

    // One squint and one peek per visit. Leaving the cursor parked never loops.
    if (hover !== off && left !== off && now - left >= 210) {
      if (left - hover >= 650) teased = Math.min(4, teased + Math.exp(-(now - left) / 24000));
      hover = off;
    }
    if (head && !held && hover === off && !preview) {
      hover = now;
      peekLeft = (cursor.u ?? .5) >= .5;
      left = off;
    } else if (!head && hover !== off && left === off) {
      left = now;
    }
    if (hover !== off && now - hover < 2420 && !preview) {
      const a = now - hover;
      const fade = left === off ? 1 : 1 - ease((now - left) / 210);
      const expect = pulse(a - 230, 490, 1450, 2190) * fade;
      const patience = 1 - .73 * clamp(teased / 2.25);
      const peek = pulse(a - 1140, 190, 465, 850) * expect;
      const lid = 1 - expect * patience * .91;
      p.ParamEyeLOpen = lid + (peekLeft ? .66 * peek * patience : 0);
      p.ParamEyeROpen = lid + (peekLeft ? 0 : .66 * peek * patience);
      p.ParamEyeLSmile = p.ParamEyeRSmile = expect * .73 * patience;
      p.ParamMouthForm = expect * (patience * .82 - .22);
      p.ParamBrowLY = p.ParamBrowRY = .21 * peek - .2 * (1 - patience) * expect;
      lean(p, strength, 0, .105 * patience * expect, (peekLeft ? 1 : -1) * 2.7 * peek);
      return Math.ceil(left === off ? 2420 - a : 210 - (now - left));
    }
    if (now - noticed < 850 && !preview) {
      stillAt = off;
      const w = pulse(now - noticed, 180, 350, 850);
      p.ParamBrowLY = p.ParamBrowRY = .3 * w;
      p.ParamMouthOpenY = .12 * w;
      look(p, 0, .15 * w);
      return Math.ceil(850 - (now - noticed));
    }
    if (canMeet && (nearby || stillAt !== off)) {
      const remaining = beside(p, now, cursor, nearby, strength);
      if (remaining) return remaining;
    }
    if (sleepiness > 0) {
      const w = ease(sleepiness);
      p.ParamEyeLOpen = Math.min(p.ParamEyeLOpen ?? 1, 1 - .49 * w);
      p.ParamEyeROpen = Math.min(p.ParamEyeROpen ?? 1, 1 - .49 * w);
      lean(p, strength, 0, -.039 * w, -1.75 * w);
    }
    if (preview && now - invitation >= 1670) preview = false;
    if (sleepiness > .35 || (!preview && (!follow || features.glances === false || scripted || nearby))) {
      invitation = off;
      preview = false;
      return 0;
    }
    // Offer one look, once. Only a new interaction may re-arm it.
    if (nextInvite === null) nextInvite = now + (features.interactionGap ?? 48) * 1000 * (1 + random());
    if (now >= nextInvite) {
      invitation = now;
      inviteSide = random() < .5 ? -1 : 1;
      nextInvite = Infinity;
    }
    const a = now - invitation;
    if (a >= 1670) return 0;
    const w = pulse(a, 320, 900, 1670);
    const turn = inviteSide * w;
    look(p, .27 * turn, .23 * w);
    lean(p, strength, .047 * turn, .06 * w, -3.4 * turn);
    p.ParamMouthForm = .51 * w;
    p.ParamBrowLY = .25 * w;
    return Math.ceil(1670 - a);
  }
  return { update, event, reset };
}
