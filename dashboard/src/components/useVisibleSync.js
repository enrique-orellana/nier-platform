import { useEffect } from "react";

// Use a stable callback per resource. Changing the resource cancels old reads.
export function useVisibleSync(sync, interval, enabled = true, initial = true) {
  useEffect(() => {
    if (!enabled) return;
    const lifetime = new AbortController();
    let active = false;
    let timer;
    let first = initial;
    const schedule = () => {
      clearTimeout(timer);
      if (!document.hidden && !lifetime.signal.aborted) {
        timer = setTimeout(run, interval);
      }
    };
    async function run() {
      if (active || document.hidden || lifetime.signal.aborted) return;
      clearTimeout(timer);
      active = true;
      const isInitial = first;
      first = false;
      try {
        await sync(lifetime.signal, isInitial);
      } finally {
        active = false;
        schedule();
      }
    }
    function resume() {
      if (document.hidden) clearTimeout(timer);
      else run();
    }
    // A discarded StrictMode mount must not start a second request.
    if (initial) Promise.resolve().then(run);
    else schedule();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      lifetime.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [sync, interval, enabled, initial]);
}

export function readSignal(signal) {
  const timeout = AbortSignal.timeout(20000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
