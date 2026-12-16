/** Entry of the PTY host process. Started by `main/services/host-client.ts`. */
import { serve } from './server'

const [path, build] = process.argv.slice(2)
if (!path || !build) process.exit(2)

// Closing the window or its terminal must not end the agents running here.
process.on('SIGHUP', () => {})
process.on('SIGINT', () => {})
process.on('uncaughtException', (error) => console.error(new Date().toISOString(), error))
process.on('unhandledRejection', (error) => console.error(new Date().toISOString(), error))

serve({ path, build, idleMs: 30_000, exit: () => process.exit(0) }).then(({ save }) => {
  // The computer is shutting down.
  process.on('SIGTERM', () => {
    save()
    process.exit(0)
  })
}).catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
