import { useSyncExternalStore } from 'react'

/**
 * A cached clock shared by staff actions: a write becomes available within one
 * tick of a cutoff without a page reload. The API still re-checks the exact
 * stored instant, so a stale tab can only cause a refused, retryable write.
 */
let cachedNow = Date.now()

function subscribeToClock(onChange: () => void) {
  const timer = setInterval(() => {
    cachedNow = Date.now()
    onChange()
  }, 30_000)
  return () => clearInterval(timer)
}

export function useStaffNow() {
  return useSyncExternalStore(
    subscribeToClock,
    () => cachedNow,
    () => 0,
  )
}
