import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'

const source = await fs.readFile(new URL('../src/services/bilibiliApi.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText
const keys = { code: -101, data: { wbi_img: {
  img_url: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
  sub_url: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
} } }

async function service(request, now = Date.now) {
  const context = vm.createContext({ URL, Date: { now } })
  const transport = new vm.SyntheticModule(['requestBiliJson'], function () { this.setExport('requestBiliJson', request) }, { context })
  const module = new vm.SourceTextModule(javascript, { context })
  await module.link(() => transport)
  await module.evaluate()
  return module.namespace
}

test('simultaneous search and space share one nav lookup and preserve Unicode signed query', async () => {
  let nav = 0
  const calls = []
  const api = await service(async url => {
    if (url.endsWith('/nav')) { nav++; await new Promise(resolve => setTimeout(resolve, 5)); return keys }
    calls.push(new URL(url))
    return { code: 0, data: {} }
  })
  await Promise.all([api.searchUser('李诺Noomi'), api.getUserVideos(249082219)])
  assert.equal(nav, 1)
  assert.equal(calls[0].searchParams.get('keyword'), '李诺Noomi')
  assert.match(calls[0].searchParams.get('w_rid'), /^[a-f0-9]{32}$/)
  assert.equal(calls[1].searchParams.get('mid'), '249082219')
})

test('missing WBI keys fail clearly without poisoning subsequent search attempts', async () => {
  let nav = 0
  let searches = 0
  const api = await service(async url => {
    if (url.endsWith('/nav')) return ++nav === 1 ? { code: -101, data: {} } : keys
    searches++
    return { code: 0, data: { result: [] } }
  })
  await assert.rejects(api.searchUser('李诺Noomi'), /签名/)
  assert.equal(searches, 0)
  await api.searchUser('李诺Noomi')
  assert.equal(nav, 2)
  assert.equal(searches, 1)
})

test('space pages share pending work, reuse successful reads, expire, and do not cache errors', async () => {
  let clock = 0
  let requests = 0
  let failNext = false
  const api = await service(async url => {
    if (url.endsWith('/nav')) return keys
    requests++
    if (failNext) { failNext = false; return { code: -352, message: '暂时拒绝' } }
    await new Promise(resolve => setTimeout(resolve, 5))
    return { code: 0, data: { list: { vlist: [] }, page: { count: 141 } } }
  }, () => clock)
  await Promise.all([api.getUserVideos(249082219), api.getUserVideos(249082219)])
  await api.getUserVideos(249082219)
  assert.equal(requests, 1)
  await api.getUserVideos(249082219, 2)
  assert.equal(requests, 2)
  clock = 5 * 60 * 1000 + 1
  failNext = true
  await assert.rejects(api.getUserVideos(249082219), /-352/)
  await api.getUserVideos(249082219)
  assert.equal(requests, 4)
})

test('restricted space falls back to public search filtered by UID with honest pagination', async () => {
  let space = 0
  let searches = 0
  const api = await service(async value => {
    const url = new URL(value)
    if (url.pathname.endsWith('/nav')) return keys
    if (url.pathname.includes('/arc/search')) {
      space++
      throw Object.assign(new Error('HTTP 412'), { status: 412 })
    }
    searches++
    assert.equal(url.searchParams.get('keyword'), '李诺Noomi')
    return { code: 0, data: { numPages: 2, numResults: 1000, result: [
      { mid: 249082219, bvid: 'BV-own', title: '本人投稿', duration: '1:30' },
      { mid: 123, bvid: 'BV-other', title: '同名或转载', duration: '2:00' },
    ] } }
  })
  const page = await api.getUserVideos(249082219, 1, 30, 'pubdate', '李诺Noomi')
  assert.equal(page.source, 'search')
  assert.equal(page.list.vlist.length, 1)
  assert.equal(page.list.vlist[0].bvid, 'BV-own')
  assert.equal(page.page.count, 1)
  assert.equal(page.hasMore, true)
  const next = await api.getUserVideos(249082219, 2, 30, 'pubdate', '李诺Noomi')
  assert.equal(next.hasMore, false)
  assert.equal(space, 1)
  assert.equal(searches, 2)
})

test('permission failures do not trigger public-search fallback', async () => {
  let searches = 0
  const api = await service(async url => {
    if (url.endsWith('/nav')) return keys
    if (url.includes('/arc/search')) throw Object.assign(new Error('Forbidden'), { status: 403 })
    searches++
  })
  await assert.rejects(api.getUserVideos(249082219, 1, 30, 'pubdate', '李诺Noomi'), /Forbidden/)
  assert.equal(searches, 0)
})
