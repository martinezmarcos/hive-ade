import { useLayoutEffect } from 'react'
import { glassHole } from '../state/glassHole'

/** What the window is made of, in front of its own glass. */
const PARTS = '.app > :is(.titlebar, .body, .status, .browser-page, .error)'

/**
 * Makes an open dialog a pane of glass. The window is cut out behind it, so the dialog shows what the window shows:
 * the desktop, blurred by the system. `backdrop-filter` cannot do it in a transparent window: the sharp text stays
 * in sight under the blur.
 */
export function GlassDialogs() {
  useLayoutEffect(() => {
    let dialog: HTMLDialogElement | null = null
    const cut = () => {
      const box = dialog?.getBoundingClientRect()
      const radius = dialog ? parseFloat(getComputedStyle(dialog).borderTopLeftRadius) : 0
      for (const part of document.querySelectorAll<HTMLElement>(PARTS)) {
        part.style.clipPath = box ? glassHole(box, part.getBoundingClientRect(), radius, part.currentCSSZoom || 1) : ''
      }
    }
    const resized = new ResizeObserver(cut)
    const look = () => {
      // Only the first one: another over it would show the one below, so it stays solid. The greeting has glass of its own.
      const open = dialog?.open && dialog.isConnected ? dialog : document.querySelector<HTMLDialogElement>('dialog[open]:not(.greeting)')
      if (open === dialog) return
      if (dialog) {
        resized.unobserve(dialog)
        delete dialog.dataset['glass']
      }
      dialog = open
      if (dialog) {
        dialog.dataset['glass'] = ''
        resized.observe(dialog, { box: 'border-box' })
      }
      cut()
    }
    const opened = new MutationObserver(look)
    opened.observe(document.querySelector('.app')!, { subtree: true, attributeFilter: ['open'] })
    window.addEventListener('resize', cut)
    look()
    return () => {
      opened.disconnect()
      resized.disconnect()
      window.removeEventListener('resize', cut)
      if (dialog) delete dialog.dataset['glass']
      dialog = null
      cut()
    }
  }, [])
  return null
}
