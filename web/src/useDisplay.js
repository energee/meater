import { useEffect, useState } from 'react'

export function keepAwake(wakeLock, page) {
  let active = true
  let pending = false
  let lock
  async function acquire() {
    if (page.visibilityState !== 'visible' || pending || (lock && !lock.released)) return
    pending = true
    try {
      const next = await wakeLock.request('screen')
      if (!active || page.visibilityState !== 'visible') await next.release()
      else lock = next
    } catch {
      // Battery saver and browser permissions can prevent a screen lock.
    } finally {
      pending = false
    }
  }
  page.addEventListener('visibilitychange', acquire)
  acquire()
  return () => {
    active = false
    page.removeEventListener('visibilitychange', acquire)
    lock?.release()
    lock = null
  }
}

export function useDisplay(cooking, restUntil, hasReadings) {
  const [focus, setFocus] = useState(false)
  const deadline = cooking || focus ? Infinity : restUntil
  useEffect(() => {
    const remaining = deadline - Date.now()
    if (!navigator.wakeLock || remaining <= 0) return
    const release = keepAwake(navigator.wakeLock, document)
    if (deadline === Infinity) return release
    const timer = setTimeout(release, remaining)
    return () => {
      clearTimeout(timer)
      release()
    }
  }, [deadline])

  function exit() {
    setFocus(false)
    if (document.fullscreenElement === document.documentElement) document.exitFullscreen()
  }

  useEffect(() => {
    if (!focus) return
    if (!hasReadings) return exit()
    const onFullscreen = () => { if (!document.fullscreenElement) setFocus(false) }
    const onKey = event => { if (event.key === 'Escape') exit() }
    document.addEventListener('fullscreenchange', onFullscreen)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen)
      document.removeEventListener('keydown', onKey)
    }
  }, [focus, hasReadings])

  function enter() {
    setFocus(true)
    // Keep the distraction-free layout even if native fullscreen is unavailable.
    if (document.fullscreenEnabled) document.documentElement.requestFullscreen().catch(() => {})
  }
  return { focus, toggle: focus ? exit : enter }
}
