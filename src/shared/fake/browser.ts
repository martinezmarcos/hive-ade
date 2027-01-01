import { HiveError, type BrowserPick } from '../contract'

/** A blue button, drawn by nobody's page. */
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="166" height="62"><rect width="166" height="62" fill="#fff"/><rect x="8" y="8" width="150" height="46" rx="6" fill="#2563eb"/><text x="83" y="37" fill="#fff" font-family="sans-serif" font-size="16" text-anchor="middle">Buy now</text></svg>')}`

export const fakePick = (id: number): BrowserPick => ({
  thumbnail: PICTURE,
  element: {
    id: id.toString(16).padStart(16, '0'), url: 'http://localhost:3000/pricing', title: 'Pricing', viewport: { width: 1180, height: 760 },
    selector: 'main > button.buy', tag: 'button', role: 'button', name: 'Buy now', text: 'Buy now',
    html: '<button class="buy" type="button">Buy now</button>', rect: { x: 515, y: 330, width: 150, height: 46 },
    styles: { display: 'inline-block', padding: '12px 30px', color: 'rgb(255, 255, 255)', 'background-color': 'rgb(37, 99, 235)', 'border-radius': '6px', 'font-size': '16px' },
    component: { framework: 'react', names: ['BuyButton', 'Pricing', 'App'], file: null }, screenshot: `/tmp/hive-paste-fake/image-${id}.png`
  }
})

/** Stands in for a `<webview>` that loads, where `system.info` says there are none. Ports 1 to 9 and `.invalid` do not answer. */
export async function loadFakePage(url: string, delayMs = 700): Promise<{ url: string; title: string }> {
  await new Promise((resolve) => setTimeout(resolve, delayMs))
  const { hostname, port } = new URL(url)
  if (/^[1-9]$/.test(port) || hostname.endsWith('.invalid')) throw new HiveError('network', `${hostname} refused the connection.`)
  return { url, title: hostname === 'localhost' ? 'Pricing' : hostname }
}
