const duration = 680
const stripCount = 32

function copyPage(source: HTMLElement) {
  const copy = source.cloneNode(true) as HTMLElement
  copy.querySelector('.page-edges')?.remove()
  copy.classList.add('turn-print')
  copy.removeAttribute('aria-labelledby')
  copy.removeAttribute('data-active')
  copy.removeAttribute('data-turn-source')
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  for (const element of copy.querySelectorAll('[id], [name], [for], [form], [autofocus]')) {
    for (const attribute of ['id', 'name', 'for', 'form', 'autofocus']) {
      element.removeAttribute(attribute)
    }
  }

  const fields = copy.querySelectorAll('input')
  source.querySelectorAll('input').forEach((input, index) => {
    if (input.type !== 'file') fields[index].value = input.value
    fields[index].checked = input.checked
  })
  return copy
}

export type PaperTurn = {
  seek: (fraction: number) => void
  settle: (commit: boolean) => void
  resume: () => void
  dispose: () => void
}

export function createPaperTurn(
  layer: HTMLElement,
  source: HTMLElement,
  scrollTop: number,
  direction: 1 | -1,
  onFinish: (commit: boolean) => void,
): PaperTurn {
  const { clientWidth: width, clientHeight: height } = layer
  if (!width || !height) throw new Error('Missing page dimensions')

  const stripWidth = width / stripCount
  const bendWidth = Math.min(width * .39, 360)
  const template = copyPage(source)
  template.style.width = width + 'px'
  template.style.setProperty('--turn-scroll', -scrollTop + 'px')

  const shadow = document.createElement('div')
  shadow.className = 'turn-shadow'
  const sheet = document.createElement('div')
  sheet.className = 'turn-sheet'
  const strips = Array.from({ length: stripCount }, (_, index) => {
    const strip = document.createElement('div')
    strip.className = 'turn-strip'
    // A fractional overlap keeps antialiasing from exposing gaps at the joins.
    strip.style.width = stripWidth + (index === stripCount - 1 ? 0 : .55) + 'px'
    strip.style.setProperty('--paper-offset', index * stripWidth + 'px')
    const front = document.createElement('div')
    front.className = 'turn-front'
    const print = template.cloneNode(true) as HTMLElement
    print.style.left = -index * stripWidth + 'px'
    front.append(print)
    strip.append(front)
    sheet.append(strip)
    return strip
  })
  layer.append(shadow, sheet)

  function paint(progress: number) {
    // The lower corner leads the turn. Keep the top-left corner pinned and
    // limit the tilt on narrow phones so the entire fold remains visible.
    const tilt = Math.min(.075, width * .115 / height) * Math.sin(Math.PI * progress)
    sheet.style.transform = `skewX(${-tilt}rad)`
    const fold = width - progress * (width + bendWidth)
    function angleAt(offset: number) {
      const bend = Math.max(0, Math.min(1, (offset - fold) / bendWidth))
      return Math.PI * bend * bend * (3 - 2 * bend)
    }
    let x = 0
    let depth = 0
    let shadowEdge = 0
    let lift = 0
    let startAngle = angleAt(0)
    for (const [index, strip] of strips.entries()) {
      const angle = angleAt((index + .5) * stripWidth)
      const endAngle = angleAt((index + 1) * stripWidth)
      const dx = stripWidth * Math.cos(angle)
      const dz = stripWidth * Math.sin(angle)
      // The lifted edge drifts down slightly, tracing a curve along the top of the sheet.
      const drop = depth * .16
      const slope = Math.atan2(dz * .16, stripWidth)
      strip.style.transform = `translate3d(${x}px, ${drop}px, ${depth}px) rotateY(${-angle}rad) skewY(${slope}rad)`
      strip.style.setProperty('--shade-start', String(Math.sin(startAngle) * .23))
      strip.style.setProperty('--shade-end', String(Math.sin(endAngle) * .23))
      startAngle = endAngle
      x += dx
      depth += dz
      shadowEdge = Math.max(shadowEdge, x)
      lift = Math.max(lift, depth)
    }
    const shadowWidth = 12 + lift * .48
    shadow.style.width = shadowWidth + 'px'
    shadow.style.transform = `translateX(${shadowEdge - shadowWidth * .32}px) skewX(${-tilt}rad)`
    shadow.style.opacity = String(Math.sin(Math.PI * progress) ** .65 * .78)
  }

  let position = 0
  let frame = 0
  let timeout = 0
  let committed = false
  let finished = false

  function seek(fraction: number) {
    position = fraction
    paint(direction === 1 ? position : 1 - position)
  }

  function finish() {
    if (finished) return
    finished = true
    onFinish(committed)
  }

  function settle(commit: boolean) {
    committed = commit
    const start = position
    const target = commit ? 1 : 0
    const ms = commit ? duration * (1 - start) : 240
    let started: number | undefined
    function tick(time: number) {
      if (finished) return
      started ??= time
      const t = Math.min(1, (time - started) / ms)
      const eased = start === 0 ? (1 - Math.cos(Math.PI * t)) / 2 : 1 - (1 - t) ** 2
      seek(start + (target - start) * eased)
      if (t === 1) finish()
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    timeout = window.setTimeout(finish, ms + 250)
  }

  const observer = new ResizeObserver(() => {
    if (layer.clientWidth !== width || layer.clientHeight !== height) finish()
  })
  observer.observe(layer)
  return {
    seek, settle,
    resume() {
      cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
    },
    dispose() {
      finished = true
      cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
      observer.disconnect()
      layer.replaceChildren()
    },
  }
}
