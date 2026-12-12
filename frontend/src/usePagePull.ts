import { useEffect, useEffectEvent, type RefObject } from 'react'

type Direction = -1 | 1
type Controls = {
  enabled: boolean
  reducedMotion: boolean
  hasNext: boolean
  hasPrevious: boolean
  busy: () => boolean
  returning: () => boolean
  step: (direction: Direction) => void
  preview: (direction: Direction, distance: number) => void
  settle: (commit: boolean) => void
}
type Drag = {
  x: number
  y: number
  pointer?: number
  axis?: 'x' | 'y'
  direction?: Direction
  done?: boolean
}

// Three lines on a wheel or a short trackpad stroke should turn one sheet.
const wheelThreshold = 48
const wheelPause = 260

function canScroll(page: HTMLElement, direction: Direction) {
  return direction < 0 ? page.scrollTop > 1 : page.scrollHeight - page.clientHeight - page.scrollTop > 1
}

export function usePagePull(
  reader: RefObject<HTMLDivElement | null>,
  activePage: RefObject<HTMLDivElement | null>,
  controls: Controls,
) {
  const latest = useEffectEvent(() => controls)
  useEffect(() => {
    const root = reader.current!
    let drag: Drag | undefined
    let wheelDirection: Direction | undefined
    let distance = 0
    let wheelDone = false
    let scrolled = false
    let timer = 0

    function pull(direction: Direction, fraction: number) {
      const api = latest()
      const complete = fraction >= 1
      // The first page goes back to the hard cover, with no loose sheet to lift.
      if (api.reducedMotion || (direction < 0 && !api.hasPrevious)) {
        if (complete) api.step(direction)
      } else {
        api.preview(direction, Math.min(1, Math.max(0, fraction)))
        if (complete) api.settle(true)
      }
      return complete
    }

    function endWheel() {
      clearTimeout(timer)
      if (distance && !wheelDone) latest().settle(false)
      distance = 0
      wheelDone = scrolled = false
      wheelDirection = undefined
    }

    function wheel(event: WheelEvent) {
      const api = latest()
      if (!api.enabled || event.ctrlKey || event.metaKey) return
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      const delta = horizontal ? event.deltaX : event.deltaY
      if (!delta) return
      const target = event.target as HTMLElement
      const direction = delta > 0 ? 1 : -1
      const field = target.closest('textarea, select')
      if (field instanceof HTMLElement && (horizontal || canScroll(field, direction))) return
      const page = activePage.current!
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.clientHeight : 1

      clearTimeout(timer)
      timer = window.setTimeout(endWheel, wheelPause)
      // Keep momentum from turning several sheets. A fresh stroke can catch
      // a partially lifted page while it is returning to its resting position.
      if (drag || wheelDone || (!distance && api.busy() && !api.returning())) {
        event.preventDefault()
        return
      }
      if (!horizontal && !distance && canScroll(page, direction)) {
        scrolled = true
        if (!page.contains(target)) {
          event.preventDefault()
          page.scrollTop += delta * unit
        }
        return
      }
      event.preventDefault()
      if (!distance && direction === 1 && !api.hasNext) return
      wheelDirection ??= direction
      distance = Math.max(0, distance + delta * unit * wheelDirection)
      if (!distance) {
        api.settle(false)
        endWheel()
        return
      }
      // Require more intent after scrolling long content or when closing the book.
      const closing = wheelDirection < 0 && !api.hasPrevious
      const threshold = scrolled ? 120 : closing ? 96 : wheelThreshold
      wheelDone = pull(wheelDirection, distance / threshold)
    }

    function begin(target: EventTarget | null, x: number, y: number, pointer?: number) {
      const api = latest()
      if (!api.enabled || api.busy() || drag || !(target instanceof Element)) return
      if (target.closest('input, textarea, select, label, a, button:not(.page-edge), [contenteditable]')) return
      endWheel()
      drag = { x, y, pointer }
    }

    function move(event: Event, x: number, y: number) {
      if (!drag || drag.done) return
      const dx = drag.x - x
      const dy = drag.y - y
      const page = activePage.current!
      if (!drag.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return
        drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
        drag.direction = (drag.axis === 'x' ? dx : dy) > 0 ? 1 : -1
        if ((drag.axis === 'y' && canScroll(page, drag.direction)) ||
            (drag.direction === 1 && !latest().hasNext)) {
          drag = undefined
          return
        }
        if (drag.pointer !== undefined) root.setPointerCapture(drag.pointer)
      }
      if (event.cancelable) event.preventDefault()
      const horizontal = drag.axis === 'x'
      const threshold = horizontal
        ? Math.min(120, Math.max(64, page.clientWidth * .22))
        : Math.min(90, Math.max(54, page.clientHeight * .10))
      const direction = drag.direction!
      drag.done = pull(direction, direction * (horizontal ? dx : dy) / threshold)
    }

    function endDrag() {
      if (drag?.axis && !drag.done) latest().settle(false)
      drag = undefined
    }

    function touchStart(event: TouchEvent) {
      if (event.touches.length !== 1) return endDrag()
      const touch = event.touches[0]
      begin(event.target, touch.clientX, touch.clientY)
    }
    function touchMove(event: TouchEvent) {
      if (!drag || drag.pointer !== undefined || event.touches.length !== 1) return
      move(event, event.touches[0].clientX, event.touches[0].clientY)
    }
    function pointerDown(event: PointerEvent) {
      if (event.pointerType === 'touch' || event.button !== 0) return
      begin(event.target, event.clientX, event.clientY, event.pointerId)
    }
    function pointerMove(event: PointerEvent) {
      if (event.pointerId === drag?.pointer) move(event, event.clientX, event.clientY)
    }
    function pointerEnd(event: PointerEvent) {
      if (event.pointerId === drag?.pointer) endDrag()
    }
    function cancel() {
      endDrag()
      endWheel()
    }

    const controller = new AbortController()
    const signal = controller.signal
    root.addEventListener('wheel', wheel, { passive: false, signal })
    root.addEventListener('touchstart', touchStart, { passive: true, signal })
    root.addEventListener('touchmove', touchMove, { passive: false, signal })
    root.addEventListener('touchend', endDrag, { signal })
    root.addEventListener('touchcancel', endDrag, { signal })
    root.addEventListener('pointerdown', pointerDown, { signal })
    window.addEventListener('pointermove', pointerMove, { signal })
    window.addEventListener('pointerup', pointerEnd, { signal })
    window.addEventListener('pointercancel', pointerEnd, { signal })
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') cancel()
    }, { signal })
    window.addEventListener('blur', cancel, { signal })
    window.addEventListener('resize', cancel, { signal })
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])
}
