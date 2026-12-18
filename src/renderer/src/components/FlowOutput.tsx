import { useLayoutEffect, useRef } from 'react'
import type { StepLine } from '@shared/contract'

const same = (a: StepLine, b: StepLine) => a.kind === b.kind && a.text === b.text

/** The snapshots are either a growing log or a rolling tail. Keep the DOM nodes
 * that occur in both so a selection or a scroll anchor survives new output. */
export function FlowOutput({ lines, running, full }: { lines: StepLine[]; running: boolean; full: boolean }) {
  const ref = useRef<HTMLPreElement>(null)
  const shown = useRef<StepLine[]>([])
  const largestHeight = useRef(0)
  function rememberHeight(el: HTMLPreElement) {
    const height = el.getBoundingClientRect().height
    if (height > largestHeight.current) {
      largestHeight.current = height
      el.style.setProperty('--flow-log-height', height + 'px')
    }
  }
  useLayoutEffect(() => {
    if (!running || full) return
    const el = ref.current!
    rememberHeight(el)
    const observer = new ResizeObserver(() => rememberHeight(el))
    observer.observe(el)
    return () => observer.disconnect()
  }, [running, full])
  useLayoutEffect(() => {
    const el = ref.current!
    function sync() {
      const old = shown.current
      let prefix = 0
      while (prefix < old.length && prefix < lines.length && same(old[prefix]!, lines[prefix]!)) prefix++
      if (prefix === old.length && prefix === lines.length) return
      let overlap = Math.min(old.length - prefix, lines.length - prefix)
      while (overlap && !lines.slice(prefix, prefix + overlap).every((line, i) => same(line, old[old.length - overlap + i]!))) overlap--
      const selection = document.getSelection()
      // A rolling tail can discard the selected line. Wait until the user
      // releases the selection before removing any existing text.
      if (prefix < old.length && selection && !selection.isCollapsed && selection.rangeCount &&
          selection.getRangeAt(0).intersectsNode(el)) return
      const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 2
      const top = el.getBoundingClientRect().top
      const anchor = Array.from(el.children).find(node => node.getBoundingClientRect().bottom > top)
      const offset = anchor ? anchor.getBoundingClientRect().top - top : 0
      for (let i = prefix; i < old.length - overlap; i++) el.children[prefix]?.remove()
      const fragment = document.createDocumentFragment()
      for (const line of lines.slice(prefix + overlap)) {
        const span = document.createElement('span')
        span.className = line.kind
        span.textContent = line.text
        fragment.append(span)
      }
      el.append(fragment)
      shown.current = lines
      if (running && !full) rememberHeight(el)
      if (atEnd && (!selection || selection.isCollapsed || !selection.rangeCount || !selection.getRangeAt(0).intersectsNode(el))) {
        el.scrollTop = el.scrollHeight
      } else if (anchor?.isConnected) {
        el.scrollTop += anchor.getBoundingClientRect().top - top - offset
      }
    }
    sync()
    document.addEventListener('selectionchange', sync)
    return () => document.removeEventListener('selectionchange', sync)
  }, [lines, running, full])
  return <pre ref={ref} className={full ? 'full-log' : running ? 'live-log' : undefined} tabIndex={0} aria-label={full ? 'Full log' : 'Step output'}/>
}
