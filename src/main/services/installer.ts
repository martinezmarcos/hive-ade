import { execFile, spawn } from 'node:child_process'
import { chmod, copyFile, readFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import updater, { type AppUpdater } from 'electron-updater'
import { HiveError } from '@shared/contract'
import { ownAppImage } from './host-client'
import { cleanEnv } from './shell-env'
import type { Installer } from './updates'

/** Another place to look in, for tests. Only this computer, so nothing else can be made to install. */
function testFeed(): string | null {
  const url = process.env['HIVE_UPDATE_URL']
  return url && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url) ? url : null
}

/**
 * electron-updater finds the release, downloads it and checks its sum. On Linux Hive puts it in place
 * itself: the library deletes an AppImage before it has the new one, and when pacman fails, also
 * because the user cancelled, it goes on to refresh the package database by itself.
 */
export async function createInstaller(quit: () => void): Promise<Installer | null> {
  if (!app.isPackaged) return null
  const appImage = ownAppImage()
  const kind = process.platform === 'win32' ? 'nsis' : appImage ? 'appimage' : await readFile(join(process.resourcesPath, 'package-type'), 'utf8').then((text) => text.trim(), () => null)
  const engine: AppUpdater | null =
    kind === 'nsis' ? new updater.NsisUpdater() : kind === 'appimage' ? new updater.AppImageUpdater() : kind === 'pacman' ? new updater.PacmanUpdater() : null
  if (!engine) return null
  engine.autoDownload = false
  engine.autoInstallOnAppQuit = false
  engine.logger = null
  // The calls reject too. Without a listener this would end Hive.
  engine.on('error', () => {})
  const feed = testFeed()
  if (feed) engine.setFeedURL({ provider: 'generic', url: feed })

  let file = ''
  return {
    find: async () => {
      const found = await engine.checkForUpdates()
      return found?.isUpdateAvailable ? found.updateInfo.version : null
    },
    download: async (onProgress) => {
      const listen = ({ percent }: { percent: number }) => onProgress(percent)
      engine.on('download-progress', listen)
      try {
        file = (await engine.downloadUpdate())[0] ?? ''
      } finally {
        engine.off('download-progress', listen)
      }
    },
    install: async () => {
      if (kind === 'nsis') {
        // It waits for Hive to end, and starts the new one. So this only comes back when it fails.
        return new Promise<void>((_, reject) => {
          engine.once('error', reject)
          engine.quitAndInstall(true, true)
        })
      }
      if (kind === 'appimage') await replace(file, appImage!)
      else await pacman(file)
      reopen()
      quit()
    }
  }
}

/** Opens Hive again once this one has ended. */
export function reopen(): void {
  if (process.platform !== 'linux' || !app.isPackaged) return app.relaunch()
  // Electron's own helper runs from the files of an AppImage, which are gone by then.
  const script = 'n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 300 ]; do sleep 0.1; n=$((n+1)); done; shift; exec "$@"'
  const program = ownAppImage() ?? process.execPath
  spawn('/bin/sh', ['-c', script, 'hive', String(process.pid), program, ...process.argv.slice(1)], {
    detached: true, stdio: 'ignore', cwd: homedir(), env: cleanEnv(process.env)
  }).unref()
}

/** Under the same name, so launchers go on working. The running one keeps the file it has open. */
async function replace(file: string, target: string): Promise<void> {
  const beside = `${target}.new`
  try {
    await copyFile(file, beside)
    await chmod(beside, 0o755)
    await rename(beside, target)
  } catch (error) {
    await rm(beside, { force: true }).catch(() => {})
    throw error
  }
}

function pacman(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('pkexec', ['/usr/bin/pacman', '-U', '--noconfirm', file], (error, _stdout, stderr) => {
      if (!error) return resolve()
      // 126 is a closed dialog, and 127 a desktop that cannot ask.
      if (error.code === 126) return reject(new HiveError('invalid', 'The update needs your password. Press Restart to try again.'))
      reject(new HiveError('internal', `pacman could not install the update. ${error.code === 127 ? `Run: sudo pacman -U ${file}` : stderr.trim().split('\n').at(-1) ?? ''}`))
    })
  })
}
