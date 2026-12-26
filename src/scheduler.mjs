// The caller owns the timer. All timestamps are monotonic milliseconds.
export function createScheduler() {
  let previous = null, due = null, rate = 0, misses = 0;

  function reset() {
    previous = due = null;
    rate = 0;misses = 0;
  }

  function begin(now, { running = true, frameLimit = 60, motionAgeMs = 0 } = {}) {
    if (!running) {
      reset();
      return { hz: 0, dt: 0, late: 0 };
    }
    const hz = frameLimit === 50 ? 50 : 60;
    const period = 1000 / hz;
    const late = due === null ? 0 : Math.max(0, now - due);
    // Keep sub-frame timer jitter from accumulating. After a missed slot
    // start a new cadence instead of emitting a burst of catch-up frames.
    const onTime = rate === hz && due !== null && Math.abs(now - due) <= period * .45;
    due = (onTime ? due : now) + period;
    const elapsed = previous === null ? period : now - previous;
    const dt = Math.max(1, Math.min(elapsed, 25)) / 1000;
    previous = now;
    if(rate!==hz)misses=0;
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
      // Nested Chromium timers can take 4 ms even for a requested 1 ms.
      // Keep the original phase for a small miss when the next frame can
      // absorb it. A second consecutive miss still yields and rebases.
      misses++;
      if(misses===1&&overrun<=150/rate)return 1;
      // A short run of slightly heavy frames is common on the first tap.
      // Yield without adding half a frame of idle time to each one. Retain
      // the longer pause for sustained overload or a second severe stall.
      const gap = misses>3 || (misses>1&&overrun>=1000/rate) ? 8 : 3;
      due = finished + (overrun > 250 / rate ? gap : 1);
    } else misses = 0;
    return Math.max(1, due - finished);
  }

  return { reset, begin, delay };
}
