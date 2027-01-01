import { useEffect, useRef, useState } from 'react'
import { loadFakePage } from '@shared/fake/browser'
import { connectView, pageReady, patchPage, savePageUrl } from '../state/browser'
import { pageFailure } from '../state/browserRules'

let nextId = 1
/** Stands in for a `<webview>` where there are none, and behaves like one as far as Hive can tell. */
export function FakePage({ pageId, url, onFocus }: { pageId: string; url: string; onFocus: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [title, setTitle] = useState('')
  useEffect(() => {
    const id = nextId++
    const history = [url]
    let at = 0, turn = 0
    const load = (to: number) => {
      const mine = ++turn
      patchPage(pageId, { loading: true, pending: history[to]! })
      void loadFakePage(history[to]!).then((page) => {
        if (mine !== turn) return
        at = to
        setTitle(page.title)
        savePageUrl(pageId, page.url)
        patchPage(pageId, { loading: false, pending: null, failure: null, title: page.title, back: at > 0, forward: at < history.length - 1 })
        pageReady(pageId)
      }, () => mine === turn && patchPage(pageId, { loading: false, pending: null, failure: pageFailure(-102, '', history[to]!) }))
    }
    const disconnect = connectView(pageId, {
      id: () => id,
      open: (next) => { history.splice(at + 1, Infinity, next); load(history.length - 1) },
      reload: () => load(at),
      stop: () => { turn++; patchPage(pageId, { loading: false, pending: null }) },
      back: () => load(Math.max(0, at - 1)),
      forward: () => load(Math.min(history.length - 1, at + 1)),
      focus: () => ref.current?.focus()
    })
    load(0)
    return () => { turn++; disconnect() }
  }, [pageId])
  return (
    <div ref={ref} className="fake-page" tabIndex={-1} onFocus={onFocus} onPointerDown={onFocus}>
      {title && <><h1>{title}</h1><p>A drawing of a page. Real ones open only in the app.</p><button type="button">Buy now</button></>}
    </div>
  )
}
