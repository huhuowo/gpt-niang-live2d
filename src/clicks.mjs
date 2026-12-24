// Each press owns a fresh media element. Events or play() rejections from a
// previous click must never finish the current one. Reuse only the two URLs.
export function createClicks({ press, release, volume = 1, enabled = true, muted = false, report }) {
  const bytes = { press, release };
  const urls = {};
  const targets = new Set();
  let current = null, destroyed = false;

  function unload() {
    const media = current?.media;
    if (!media) return;
    current.media = null;
    media.onplaying = media.onended = media.onerror = null;
    media.pause();
    media.removeAttribute('src');
    media.load();
  }

  function cancel() {
    unload();
    current = null;
  }

  function play(kind) {
    if (!bytes[kind]?.byteLength) {
      if (kind === 'release') current = null;
      return;
    }
    const media = document.createElement('audio');
    current.media = media;
    function finish() {
      if (current?.media !== media) return;
      unload();
      if (kind === 'release') current = null;
      else if (current.up) play('release');
    }
    media.onplaying = () => {
      media.onplaying = null;
      if (current?.media === media) report?.(kind);
    };
    media.onended = media.onerror = finish;
    try {
      media.muted = muted;
      media.volume = Math.max(0, Math.min(1, volume));
      media.src = urls[kind] ??= URL.createObjectURL(new Blob([bytes[kind]], { type: 'audio/wav' }));
      media.play().catch(finish);
    } catch {
      finish();
    }
  }

  function down(event) {
    if (!enabled || event.button !== 0) return;
    cancel();
    current = { id: event.pointerId, up: false, media: null };
    play('press');
  }

  function up(event) {
    if (!current || current.id !== event.pointerId || current.up) return;
    current.up = true;
    if (!current.media) play('release');
  }

  function pointerCancel(event) {
    if (current && current.id === event.pointerId) cancel();
  }

  function enable(on) {
    enabled = !destroyed && !!on;
    if (enabled) return;
    cancel();
    for (const key of Object.keys(urls)) {
      URL.revokeObjectURL(urls[key]);
      delete urls[key];
    }
  }

  const listener = { capture: true, passive: true };
  window.addEventListener('pointerup', up, listener);
  window.addEventListener('pointercancel', pointerCancel, listener);
  return {
    bind(element) {
      if (destroyed || targets.has(element)) return;
      targets.add(element);
      element.addEventListener('pointerdown', down, listener);
    },
    enable,
    destroy() {
      destroyed = true;
      enable(false);
      for (const element of targets) element.removeEventListener('pointerdown', down, listener);
      targets.clear();
      window.removeEventListener('pointerup', up, listener);
      window.removeEventListener('pointercancel', pointerCancel, listener);
      bytes.press = bytes.release = null;
    },
  };
}
