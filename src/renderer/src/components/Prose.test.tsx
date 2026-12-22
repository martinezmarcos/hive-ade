import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Prose } from './Prose'

vi.mock('../api', () => ({ hive: {} }))
vi.mock('../state/data', () => ({ run: vi.fn() }))

it('renders tables and emphasis as elements without interpreting HTML or loading images', () => {
  const html = renderToStaticMarkup(<Prose text={'*Italic* and **bold**\n\n| Name | Count |\n| --- | --- |\n| <img src=x> | 2 |\n\n![Picture](https://example.com/image.png)'}/>)
  expect(html).toContain('<em>Italic</em>')
  expect(html).toContain('<strong>bold</strong>')
  expect(html).toContain('<th scope="col">Name</th>')
  expect(html).toContain('<td>&lt;img src=x&gt;</td>')
  expect(html).not.toContain('<img')
  expect(html).toContain('Picture</button>')
})

it('preserves the existing list, code block and plain pipe text rendering', () => {
  const html = renderToStaticMarkup(<Prose text={'- A task\n\n```ts\n| not a table |\n```\n| plain text |'}/>)
  expect(html).toContain('A task')
  expect(html).toContain('<pre>| not a table |')
  expect(html).toContain('| plain text |')
  expect(html).not.toContain('<table')
})
