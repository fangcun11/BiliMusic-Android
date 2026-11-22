import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import vm from 'node:vm'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import ts from 'typescript'

const javascript = ts.transpileModule(fs.readFileSync('electron/downloads.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText
async function desktop(root) {
  const handlers = new Map()
  const context = vm.createContext({ Buffer, Request, Response, AbortController, URL, fetch, setTimeout, clearTimeout })
  const deps = { electron: { app: { getPath: name => path.join(root, name) }, ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, shell: { openPath: async () => '' }, net: { fetch }, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } },
    'node:fs': { default: fs }, 'node:path': { default: path }, 'node:stream': { Readable, Transform }, 'node:stream/promises': { pipeline } }
  const module = new vm.SourceTextModule(javascript, { context })
  await module.link(name => new vm.SyntheticModule(Object.keys(deps[name]), function () {
    Object.entries(deps[name]).forEach(([key, value]) => this.setExport(key, value))
  }, { context }))
  await module.evaluate()
  module.namespace.registerDownloadHandlers()
  return { call: (method, input) => handlers.get(`downloads:${method}`)(null, input), response: module.namespace.localDownloadResponse }
}
async function until(check) {
  const end = Date.now() + 5000
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)) }
  throw Error('Download did not reach expected state')
}

test('streamed native download survives restart and serves exact local range bytes without network', async t => {
  const root = fs.mkdtempSync(path.join(process.cwd(), 'output', 'download-contract-'))
  const payload = Buffer.from(Array.from({ length: 65536 }, (_, index) => index % 251))
  let referer
  const server = http.createServer((req, res) => { referer = req.headers.referer; res.writeHead(200, { 'Content-Length': payload.length }); res.end(payload) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const api = await desktop(root)
  await api.call('enqueue', { id: 'BVtest_42', url: `http://127.0.0.1:${server.address().port}/audio`, filename: '../音乐.m4a', mimeType: 'audio/mp4' })
  await until(async () => (await api.call('list')).jobs[0]?.state === 'completed')
  assert.equal(referer, undefined)
  server.close()
  const restored = await desktop(root)
  const result = await restored.call('list')
  assert.equal(result.jobs[0].localUrl, 'app://local/__downloads/BVtest_42')
  const response = restored.response(new Request(result.jobs[0].localUrl, { headers: { Range: 'bytes=101-209' } }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), `bytes 101-209/${payload.length}`)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload.subarray(101, 210))
  const suffix = restored.response(new Request(result.jobs[0].localUrl, { headers: { Range: 'bytes=-15' } }))
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), payload.subarray(-15))
  assert.equal(restored.response(new Request(result.jobs[0].localUrl, { headers: { Range: 'bytes=999999-' } })).status, 416)
  assert.equal(restored.response(new Request('app://local/__downloads/not-indexed')).status, 404)
  await restored.call('remove', { id: 'BVtest_42' })
  assert.equal((await restored.call('list')).jobs.length, 0)
  assert.equal(restored.response(new Request(result.jobs[0].localUrl)).status, 404)
})

test('cancelling a running stream removes its partial file and cannot resurrect the job', async t => {
  const root = fs.mkdtempSync(path.join(process.cwd(), 'output', 'download-cancel-'))
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Length': 1024 * 1000 })
    const interval = setInterval(() => res.write(Buffer.alloc(1024)), 10)
    req.on('close', () => clearInterval(interval))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const api = await desktop(root)
  await api.call('enqueue', { id: 'BVcancel_1', url: `http://127.0.0.1:${server.address().port}/audio`, filename: '音频.m4a', mimeType: 'audio/mp4' })
  await until(async () => (await api.call('list')).jobs[0]?.received > 0)
  await api.call('remove', { id: 'BVcancel_1' })
  assert.equal((await api.call('list')).jobs.length, 0)
  assert.deepEqual(fs.readdirSync(path.join(root, 'music', 'BiliMusic')), [])
})
