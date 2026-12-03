import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import net from 'node:net'
import { PassThrough } from 'node:stream'
import { ensureHome, runAndroidProfile } from './profile-boot.mjs'

const [socketPath, dshHome, workspace] = process.argv.slice(2)
if (!socketPath || !dshHome || !workspace) {
  throw new Error('usage: host.mjs <socket-path> <dsh-home> <workspace>')
}

process.env.DSH_HOME = dshHome
process.env.DSH_TELEMETRY_DISABLED = '1'
const runtimeConfig = JSON.parse(readFileSync(join(dshHome, 'runtime-config.json'), 'utf8'))
if (runtimeConfig.apiKey) process.env.DEEPSEEK_API_KEY = runtimeConfig.apiKey
if (runtimeConfig.model) process.env.DSH_MODEL = runtimeConfig.model
process.chdir(workspace)
ensureHome()

const logDir = join(dshHome, 'logs')
mkdirSync(logDir, { recursive: true })
const logPath = join(logDir, 'android-runtime.log')
const stderr = new PassThrough()
stderr.on('data', (chunk) => appendFileSync(logPath, chunk))
Object.defineProperty(process, 'stderr', { value: stderr, configurable: true })

const input = new PassThrough()
const output = new PassThrough()
Object.defineProperty(process, 'stdin', { value: input, configurable: true })
Object.defineProperty(process, 'stdout', { value: output, configurable: true })

let activeSocket
let shuttingDown = false

try { rmSync(socketPath, { force: true }) } catch {}

const server = net.createServer((socket) => {
  if (activeSocket) {
    socket.destroy()
    return
  }
  activeSocket = socket
  socket.on('error', (error) => appendFileSync(logPath, `socket: ${String(error)}\n`))
  socket.on('close', () => {
    if (activeSocket === socket) activeSocket = undefined
  })
  socket.pipe(input)
  output.pipe(socket)
})

await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(socketPath, resolve)
})

process.exit = (code = 0) => {
  if (shuttingDown) return
  shuttingDown = true
  activeSocket?.end()
  server.close()
  appendFileSync(logPath, `dsh requested exit ${code}\n`)
}

try {
  await runAndroidProfile()
  appendFileSync(logPath, 'DSH profile ready\n')
} catch (error) {
  appendFileSync(logPath, `DSH startup failed: ${error?.stack ?? String(error)}\n`)
  output.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'sidekick/error', params: { message: String(error?.message ?? error) } })}\n`)
  activeSocket?.end()
  server.close()
}
