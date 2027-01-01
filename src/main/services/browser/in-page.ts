/**
 * Functions that run inside a page. They travel as text, so they can use nothing from outside themselves.
 * What they return comes from a hostile place: `element.ts` checks it.
 */

declare global {
  // Only in Hive's own world of the page, where its scripts cannot look.
  var hiveStopPicking: (() => void) | undefined
}

/** Ends the pick from the scripts of the page. All the page gains by sending it is not being pointed at. */
export const STOP_EVENT = 'hive-stop-picking'

/**
 * Draws over the page until the user clicks an element. Runs apart from the scripts of the page, which
 * therefore cannot change what it calls, nor click for the user. Null when it was stopped, or it starts after `deadline`.
 */
export function pickInPage(accent: string, styleKeys: readonly string[], stopEvent: string, deadline: number): Promise<unknown> {
  // The page was stuck, and nobody waits for this any more.
  if (Date.now() > deadline) return Promise.resolve(null)
  globalThis.hiveStopPicking?.()
  return new Promise((resolve) => {
    const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA'])
    /** Code, and what the user writes. */
    const skipped = (e: Element) => SKIPPED.has(e.tagName) || (e instanceof HTMLElement && e.isContentEditable)
    const TEST_KEYS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa']
    /** Addresses lose a user and what follows `?` or `#`, where tokens go. */
    const bare = (text: string) => text.replace(/([a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>]+/gi, (url) => url.replace(/\/\/[^/?#]*@/, '//').replace(/[?#].+/s, '…'))
    const host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;cursor:crosshair;z-index:2147483647'
    host.popover = 'manual'
    const box = document.createElement('div')
    box.style.cssText = `position:fixed;display:none;box-sizing:border-box;border:2px solid ${accent};background:color-mix(in srgb,${accent} 18%,transparent);border-radius:2px`
    const label = document.createElement('div')
    label.style.cssText = 'position:fixed;display:none;max-width:90vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 7px;border-radius:5px;background:#161616;color:#fff;font:12px/1.4 system-ui,sans-serif'
    host.attachShadow({ mode: 'closed' }).append(box, label)

    const under = (x: number, y: number): Element | null => {
      let found = document.elementsFromPoint(x, y).find((e) => e !== host) ?? null
      while (found?.shadowRoot) {
        const root: ShadowRoot = found.shadowRoot
        const inner = root.elementsFromPoint(x, y).find((e) => e.getRootNode() === root)
        if (!inner) break
        found = inner
      }
      return found
    }

    /** Names a person wrote, and not the ones a build makes. */
    const steady = (name: string) => /^[a-z][a-z_-]*$/i.test(name) && name.length <= 40 && !/^(css|sc|jsx|svelte)-|__/.test(name)
    const selectorIn = (element: Element, root: Document | ShadowRoot): string => {
      const only = (selector: string) => root.querySelectorAll(selector).length === 1
      const own = (e: Element): string | null => {
        if (/^[a-z][\w-]*$/i.test(e.id) && !/\d{3}/.test(e.id) && only('#' + e.id)) return '#' + e.id
        for (const key of [...TEST_KEYS, 'name']) {
          const value = e.getAttribute(key)
          if (value && value.length <= 60 && only(`[${key}=${CSS.escape(value)}]`)) return `[${key}=${CSS.escape(value)}]`
        }
        return null
      }
      const step = (e: Element): string => {
        const plain = CSS.escape(e.localName) + [...e.classList].filter(steady).slice(0, 2).map((c) => '.' + c).join('')
        const twins = [...(e.parentNode?.children ?? [])].filter((s) => s.localName === e.localName)
        return twins.length > 1 && twins.some((s) => s !== e && s.matches(plain)) ? `${plain}:nth-of-type(${twins.indexOf(e) + 1})` : plain
      }
      let path = ''
      for (let e: Element | null = element; e; e = e.parentElement) {
        const known = own(e)
        path = (known ?? step(e)) + (path && ' > ' + path)
        if (known || only(path)) break
      }
      return path
    }
    const selectorOf = (element: Element): string => {
      const root = element.getRootNode()
      if (root instanceof ShadowRoot) return `${selectorOf(root.host)} >>> ${selectorIn(element, root)}`
      return selectorIn(element, document)
    }

    /** Stops at `max`, because the element can be the whole page. */
    const textOf = (element: Element, max: number): string => {
      let out = ''
      const walk = (node: Node) => {
        for (let child = node.firstChild; child && out.length < max; child = child.nextSibling) {
          if (child instanceof Text) out += child.data.slice(0, max).replace(/\s+/g, ' ')
          else if (child instanceof Element && !skipped(child)) {
            walk(child)
            out += ' '
          }
        }
      }
      if (!skipped(element)) walk(element)
      return bare(out).replace(/\s+/g, ' ').trim().slice(0, max)
    }
    /** Null leaves it out: what was typed, hidden tokens, data and code of the page. */
    const attribute = (tag: string, key: string, value: string): string | null => {
      if (/^(value|srcset|srcdoc|ping|integrity|aria-value.*|on.*)$/i.test(key) || /token|secret|csrf|nonce|api-?key/i.test(key)) return null
      if (key.startsWith('data-') && !TEST_KEYS.includes(key)) return null
      if (tag === 'meta' && key === 'content') return null
      // Not worth reading CSS for: it has escapes, and its addresses can hold anything.
      if (key === 'style' && /url|image|src|\\/i.test(value)) return null
      if (/^\s*(data|blob|javascript):/i.test(value)) return value.trim().split(':')[0] + ':…'
      const address = /^(href|src|action|formaction|poster|data|xlink:href|cite|background|longdesc|codebase|manifest|usemap)$/i.test(key) || /^\s*(\.{0,2}\/|\?|[a-z][a-z0-9+.-]*:\/\/)/i.test(value)
      return address ? bare(value).replace(/[?#].+/s, '…') : bare(value)
    }
    const htmlOf = (element: Element, max: number): string => {
      let out = ''
      const walk = (e: Element) => {
        const name = e.localName
        out += '<' + name
        for (const { name: key, value } of e.attributes) {
          if (out.length > max) return
          // Only the start is shown, and the drawing of an icon can be huge.
          const shown = attribute(name, key, value.slice(0, 2_000))
          if (shown === null) continue
          out += ` ${key}="${(shown.length > 160 ? shown.slice(0, 160) + '…' : shown).replaceAll('"', '&quot;')}"`
        }
        out += '>'
        if (/^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(name)) return
        if (skipped(e)) out += e.firstChild ? '…' : ''
        else for (let child = e.firstChild; child && out.length <= max; child = child.nextSibling) {
          if (child instanceof Text) out += bare(child.data.slice(0, max)).replace(/\s+/g, ' ')
          else if (child instanceof Element) walk(child)
        }
        if (out.length <= max) out += `</${name}>`
      }
      walk(element)
      return out.length > max ? out.slice(0, max) + '…' : out
    }

    const roleOf = (e: Element): string | null => {
      const given = e.getAttribute('role')
      if (given) return given
      if (e instanceof HTMLInputElement) {
        return { button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox', password: null, hidden: null }[e.type as 'button'] ?? 'textbox'
      }
      if (/^h[1-6]$/.test(e.localName)) return 'heading'
      if (e.localName === 'a') return e.hasAttribute('href') ? 'link' : null
      return ({ button: 'button', select: 'combobox', textarea: 'textbox', img: 'img', nav: 'navigation', main: 'main', aside: 'complementary', dialog: 'dialog', ul: 'list', ol: 'list', li: 'listitem', table: 'table', form: 'form' } as Record<string, string>)[e.localName] ?? null
    }
    const nameOf = (e: Element): string | null => {
      const root = e.getRootNode() as Document | ShadowRoot
      const labelled = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? root.getElementById(id) : null)).map((l) => (l ? textOf(l, 200) : '')).join(' ').trim()
      const labels = 'labels' in e ? [...((e.labels as NodeListOf<Element> | null) ?? [])].map((l) => textOf(l, 200)).join(' ').trim() : ''
      const role = roleOf(e)
      const inside = role && /^(button|link|heading|tab|menuitem|option)$/.test(role) ? textOf(e, 200) : ''
      return bare(labelled || e.getAttribute('aria-label') || labels || e.getAttribute('alt') || inside || e.getAttribute('title') || e.getAttribute('placeholder') || '') || null
    }

    let at: [number, number] | null = null
    const draw = () => {
      const element = at && under(...at)
      box.style.display = label.style.display = element ? 'block' : 'none'
      if (!element) return
      const { x, y, width, height } = element.getBoundingClientRect()
      Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` })
      const named = [...element.classList].find(steady)
      label.textContent = `${element.localName}${named ? '.' + named : ''}  ${Math.round(width)} × ${Math.round(height)}`
      const top = y >= 28 ? y - 26 : Math.min(y + height + 4, innerHeight - 26)
      Object.assign(label.style, { left: `${Math.max(4, Math.min(x, innerWidth - label.offsetWidth - 4))}px`, top: `${Math.max(4, top)}px` })
    }

    const stop = () => {
      for (const type of TAKEN) removeEventListener(type, take, true)
      removeEventListener('scroll', draw, true)
      removeEventListener(stopEvent, give)
      host.remove()
      globalThis.hiveStopPicking = undefined
    }
    const give = () => {
      stop()
      resolve(null)
    }
    const TAKEN = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend']
    const take = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      // A page can send events too, and only the user chooses.
      if (!event.isTrusted || !(event instanceof MouseEvent)) return
      at = [event.clientX, event.clientY]
      if (event.type === 'mousemove') draw()
      if (event.type !== 'click' || event.button !== 0) return
      const element = under(...at)
      if (!element) return
      const [x, y] = at
      stop()
      const rect = element.getBoundingClientRect()
      const computed = getComputedStyle(element)
      const read = {
        x, y,
        viewport: { width: innerWidth, height: innerHeight },
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        selector: selectorOf(element), tag: element.localName, role: roleOf(element), name: nameOf(element)?.slice(0, 200) ?? null,
        text: textOf(element, 300), html: htmlOf(element, 2_000),
        styles: Object.fromEntries(styleKeys.map((key) => [key, computed.getPropertyValue(key)] as const)
          .filter(([, value]) => value && !/^(none|normal|auto|static|visible|0px|0px none.*|rgba\(0, 0, 0, 0\))$/.test(value)))
      }
      // The picture comes next, and the box has to be gone from the screen by then. A window out of sight draws no frames.
      setTimeout(() => resolve(read), 500)
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(read)))
    }
    for (const type of TAKEN) addEventListener(type, take, { capture: true, passive: false })
    addEventListener('scroll', draw, true)
    addEventListener(stopEvent, give)
    globalThis.hiveStopPicking = give
    // Nothing outside an open modal dialog can be clicked.
    const modal = [...document.querySelectorAll('dialog:modal')].at(-1)
    ;(modal ?? document.documentElement).append(host)
    host.showPopover()
  })
}

/** What the framework of the page calls the element at that point. Only the page's own scripts can see it, so here it can be faked. */
export function componentAt(x: number, y: number): unknown {
  const short = (text: unknown) => (typeof text === 'string' ? text.slice(0, 300) : null)
  let element = document.elementFromPoint(x, y)
  for (let inner; (inner = element?.shadowRoot?.elementFromPoint(x, y)) && inner !== element; ) element = inner
  for (let e: Element | null = element; e; e = e.parentElement) {
    const node = e as unknown as Record<string, any>
    const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'))
    const names: string[] = []
    let file: string | null = null
    if (key) {
      for (let fiber = node[key], i = 0; fiber && names.length < 6 && i < 300; fiber = fiber.return, i++) {
        // React 19 no longer says where.
        if (!file && fiber._debugSource) file = short(`${fiber._debugSource.fileName}:${fiber._debugSource.lineNumber}`)
        const { type } = fiber
        if (!type || typeof type === 'string') continue
        const name = short(type.displayName || type.name || type.render?.displayName || type.render?.name || type.type?.displayName || type.type?.name)
        // A production build leaves names of one or two letters, which say nothing.
        if (name && name.length > 2 && names.at(-1) !== name) names.push(name)
      }
      return { framework: 'react', names, file }
    }
    if (node['__vueParentComponent']) {
      for (let vue = node['__vueParentComponent'], i = 0; vue && names.length < 6 && i < 300; vue = vue.parent, i++) {
        file ??= short(vue.type?.__file)
        const name = short(vue.type?.name || vue.type?.__name)
        if (name && name.length > 2 && names.at(-1) !== name) names.push(name)
      }
      return { framework: 'vue', names, file }
    }
  }
  return null
}
