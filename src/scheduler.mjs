// The caller owns the timer. All timestamps are monotonic milliseconds.
export function createScheduler() {
  let lastActivity, busyUntil = -Infinity;
  let previous = null, due = null, rate = 0, missed = false;

  function reset(now) {
    lastActivity = now;
    busyUntil = -Infinity;
    previous = due = null;
    rate = 0;missed = false;
  }

  function wake(now, ms = 680) {
    lastActivity = now;
    busyUntil = Math.max(busyUntil, now + ms);
    // Pull a slow frame forward once. A stream of input must not keep
    // cancelling the timer that is about to deliver the first response.
    if (rate && rate < 50 && due !== null && due > now + 1) {
      due = null;
      return true;
    }
    return false;
  }

  function begin(now, { running = true, frameLimit = 60, adaptive = true,
    saver = false, saverHz = 8, sleeping = false, active = false, motionAgeMs = 0 } = {}) {
    if (!running) {
      reset();
      return { hz: 0, dt: 0, late: 0 };
    }
    if (lastActivity === undefined || active) lastActivity = now;
    const idle = now - lastActivity;
    const limit = frameLimit === 50 ? 50 : 60;
    const economy = saverHz === 4 ? 4 : 8;
    let hz = limit;
    if (sleeping) hz = saver ? economy : 12;
    else if (!active && now >= busyUntil) {
      if (saver) hz = economy;
      else if (adaptive && idle >= 3000) hz = idle >= 25000 ? 20 : 30;
    }

    const period = 1000 / hz;
    const late = due === null ? 0 : Math.max(0, now - due);
    // Keep sub-frame timer jitter from accumulating. After a missed slot
    // start a new cadence instead of emitting a burst of catch-up frames.
    const onTime = rate === hz && due !== null && Math.abs(now - due) <= (hz < 30 ? period * .4 : period / 4);
    due = (onTime ? due : now) + period;
    // A 20 Hz idle step needs its full 50 ms. On a sudden wake the new
    // motion only just started, so don't integrate the preceding idle gap.
    const elapsed = previous === null ? Math.min(25, period) : now - previous;
    const cap = Math.min(250, Math.max(25, 1.25 * period));
    const dt = Math.max(1, Math.min(elapsed, cap)) / 1000;
    previous = now;
    if(rate!==hz)missed=false;
    rate = hz;
    // A timed pose can fall behind its expression on a slow renderer. Only
    // the player's motion may catch up, never input or the sleep timer.
    // Cap at one supported player step, even on a long main thread stall.
    const motionDt = motionAgeMs > 0
      ? Math.max(dt, Math.min(elapsed, motionAgeMs, 100) / 1000) : dt;
    return { hz, dt, late, motionDt };
  }

  function delay(finished) {
    if (due === null) return null;
    // A long render can miss the deadline even if the timer fired on time.
    // Rebase here as well so it isn't charged a second time as timer jitter.
    if (finished > due) {
      const overrun = finished - due;
      // Give one-off stalls a short recovery gap. During sustained
      // overload keep yielding to input and the compositor.
      const gap = missed || rate < 50 ? 8 : 3;
      due = finished + (overrun > 250 / rate ? gap : 1);
      missed = true;
    } else missed = false;
    return Math.max(1, due - finished);
  }

  return { reset, wake, begin, delay };
}
