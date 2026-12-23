import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Wallpaper } from './wallpaper'

let home: string
let wallpaper: Wallpaper
const emit = vi.fn()
const current = () => join(home, '.local/state/omarchy/current')
const point = (name: string) => {
  symlinkSync(join(home, name), join(current(), 'next'))
  renameSync(join(current(), 'next'), join(current(), 'background'))
}

beforeEach(() => {
  emit.mockClear()
  home = mkdtempSync(join(tmpdir(), 'hive-wall-'))
  wallpaper = new Wallpaper({ home, emit })
})
afterEach(() => {
  wallpaper.dispose()
  rmSync(home, { recursive: true, force: true })
})

it('says nothing on a desktop it does not know', async () => {
  await wallpaper.start()
  expect(await wallpaper.read()).toBeNull()
})

// Only Omarchy has the link, and Windows lets no one make one without permission.
it.skipIf(process.platform === 'win32')('reads the picture, tells when it is another one, and leaves videos out', async () => {
  mkdirSync(current(), { recursive: true })
  writeFileSync(join(home, 'a.webp'), 'one')
  writeFileSync(join(home, 'b.png'), 'two')
  writeFileSync(join(home, 'c.mp4'), 'film')
  point('a.webp')
  await wallpaper.start()
  expect(Buffer.from((await wallpaper.read())!).toString()).toBe('one')
  point('b.png')
  await vi.waitFor(() => expect(emit).toHaveBeenCalledWith('wallpaper.changed', null))
  expect(Buffer.from((await wallpaper.read())!).toString()).toBe('two')
  point('c.mp4')
  await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(2))
  expect(await wallpaper.read()).toBeNull()
})

it('reads the copy that Windows keeps, and tells when it is another one', async () => {
  const themes = join(home, 'Themes')
  mkdirSync(themes)
  writeFileSync(join(themes, 'TranscodedWallpaper'), 'one')
  wallpaper = new Wallpaper({ home, emit, themes })
  await wallpaper.start()
  expect(Buffer.from((await wallpaper.read())!).toString()).toBe('one')
  writeFileSync(join(themes, 'TranscodedWallpaper'), 'another')
  await vi.waitFor(() => expect(emit).toHaveBeenCalledWith('wallpaper.changed', null))
  expect(Buffer.from((await wallpaper.read())!).toString()).toBe('another')
})
