/** Web pages inside Hive. The page is a `<webview>` of the renderer, and the system side guards it. */

/** The only session a page can have: `<webview partition={BROWSER_PARTITION}>`. It keeps its own sign-ins. */
export const BROWSER_PARTITION = 'persist:hive-browser'

/** What an agent needs to find an element and correct it. All of it was read from the page, so show it as plain text only. */
export type PickedElement = {
  /** Random, and made after the page was read. It closes the page's data in the message, so the page cannot. */
  id: string
  /** Without query or fragment, which often carry secrets. */
  url: string
  title: string
  /** Size of the page on screen, in its CSS px. */
  viewport: { width: number; height: number }
  /** Short, and the only match when it was picked. ` >>> ` enters a shadow root. */
  selector: string
  tag: string
  role: string | null
  /** What a screen reader calls it. */
  name: string | null
  text: string
  /** Cut. Never has what was typed into a field. */
  html: string
  rect: { x: number; y: number; width: number; height: number }
  /** Computed values, only those that say something. */
  styles: Record<string, string>
  /** From the element up. `file` only where the framework tells. */
  component: { framework: 'react' | 'vue'; names: string[]; file: string | null } | null
  /** The file of its picture. Null when it could not be taken. */
  screenshot: string | null
}

/** `thumbnail` is a small data URL of the same picture, to show before sending. */
export type BrowserPick = { element: PickedElement; thumbnail: string | null }
