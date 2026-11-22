import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const javascript = ts.transpileModule(fs.readFileSync('src/services/downloads.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText
async function service() {
  const storage = new Map(), native = new Map(), enqueued = [], requests = []
  let failures = false, lookups = 0
  let detailFailure = false
  const context = vm.createContext({ console, Date, Map, Set, JSON, document: { visibilityState: 'visible' },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    window: { electronAPI: { downloads: {
      list: async () => ({ jobs: [...native.values()], directory: '/music' }),
      enqueue: async input => {
        enqueued.push(input)
        const job = { id: input.id, state: failures ? 'failed' : 'completed', received: 100, total: 100, localUrl: failures ? undefined : `app://local/__downloads/${input.id}`, error: failures ? 'HTTP403' : undefined }
        native.set(job.id, job); return job
      },
      remove: async ({ id }) => { native.delete(id) },
    } } } })
  const bili = new vm.SyntheticModule(['getVideoDetail', 'getPlayUrl'], function () {
    this.setExport('getVideoDetail', async () => { if (detailFailure) throw Error('view -404'); return { cid: 11, pages: [{ cid: 11, duration: 5, part: 'P1' }, { cid: 22, duration: 7, part: 'P2' }] } })
    this.setExport('getPlayUrl', async (bvid, cid, aid) => { requests.push({ bvid, cid, aid }); lookups++; return { timelength: cid === 11 ? 5000 : 7000, dash: { audio: [{ baseUrl: `https://audio.test/${cid}/${lookups}`, mimeType: 'audio/mp4', bandwidth: 100, id: 30280 }] } } })
  }, { context })
  await bili.link(() => {}); await bili.evaluate()
  const deps = {
    '@capacitor/core': { Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' }, registerPlugin: () => ({}) },
    '@/utils/storage': { loadAppSettings: () => ({ downloadQuality: '高品质', downloadDir: '' }) },
  }
  const module = new vm.SourceTextModule(javascript, { context, importModuleDynamically: async () => bili })
  await module.link(name => new vm.SyntheticModule(Object.keys(deps[name]), function () { Object.entries(deps[name]).forEach(([key, value]) => this.setExport(key, value)) }, { context }))
  await module.evaluate()
  return { api: module.namespace, native, storage, enqueued, requests, setFailure: value => { failures = value }, setDetailFailure: value => { detailFailure = value } }
}
const track = { id: 'BVoffline', bvid: 'BVoffline', title: '合集', artist: '作者', duration: 12 }
async function until(check) {
  const end = Date.now() + 3000
  while (Date.now() < end) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)) }
  throw Error('Download state timeout')
}

test('multipart downloads deduplicate and produce an offline source for every part', async () => {
  const client = await service()
  await Promise.all([client.api.startDownload(track), client.api.startDownload(track)])
  await until(() => client.api.getDownloads()[0].state === 'completed')
  assert.equal(client.enqueued.length, 2)
  const source = await client.api.getDownloadedSource(track.id)
  assert.equal(source.duration, 12)
  assert.equal(source.parts.length, 2)
  assert.match(source.localParts[22].audioUrl, /__downloads\/BVoffline_22$/)
  assert.equal(source.localParts[22].duration, 7)
  assert.equal(JSON.stringify(client.api.getDownloads()[0].track).includes('localUrl'), false)
  await client.api.cancelDownload(track.id, true)
  assert.equal(client.api.getDownloads().length, 0)
  assert.equal(client.native.size, 0)
})

test('failed downloads refresh source URLs on retry and missing local files lose offline status', async () => {
  const client = await service()
  client.setFailure(true)
  await client.api.startDownload(track)
  await until(() => client.api.getDownloads()[0].state === 'failed')
  const oldUrl = client.enqueued[0].url
  client.setFailure(false)
  await client.api.startDownload(track)
  await until(() => client.api.getDownloads()[0].state === 'completed')
  assert.notEqual(client.enqueued[1].url, oldUrl)
  client.native.delete('BVoffline_22')
  await client.api.refreshDownloads()
  assert.equal(await client.api.getDownloadedSource(track.id), null)
  assert.equal(client.api.getDownloads()[0].state, 'failed')
})

test('music-center tracks with a missing video detail use their known avid and cid', async () => {
  const client = await service()
  client.setDetailFailure(true)
  await client.api.startDownload({ ...track, id: 'music-metadata', bvid: 'music-metadata', aid: 55, cid: 33 })
  await until(() => client.api.getDownloads()[0].state === 'completed')
  assert.equal(client.requests[0].aid, 55)
  assert.equal(client.requests[0].cid, 33)
  assert.equal(client.enqueued.length, 1)
})
