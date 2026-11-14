import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'

const source = await fs.readFile(new URL('../src/utils/biliRequest.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText

async function transport(get, { native = true, fetch } = {}) {
  const context = vm.createContext({ URL, AbortController, navigator: { userAgent: 'Android WebView' },
    setTimeout: (callback, delay) => setTimeout(callback, delay === 600 ? 0 : delay), clearTimeout,
    fetch: fetch || (() => { throw Error('Android must use native HTTP') }),
  })
  const sdk = new vm.SyntheticModule(['Capacitor', 'CapacitorHttp'], function () {
    this.setExport('Capacitor', { isNativePlatform: () => native, getPlatform: () => native ? 'android' : 'web' })
    this.setExport('CapacitorHttp', { get })
  }, { context })
  const module = new vm.SourceTextModule(javascript, { context })
  await module.link(() => sdk)
  await module.evaluate()
  return module.namespace
}

const signedUrl = 'https://api.bilibili.com/x/web-interface/wbi/search/type?keyword=%E6%9D%8E%E8%AF%BAnoomi&wts=123&w_rid=abc'

test('Android preserves signed URL and space headers via native HTTP', async () => {
  const api = await transport(async options => {
    assert.equal(options.url, signedUrl)
    assert.equal(options.shouldEncodeUrlParams, false)
    assert.equal(options.headers.Referer, 'https://space.bilibili.com/249082219/video')
    assert.equal(options.headers.Origin, 'https://space.bilibili.com')
    return { status: 200, data: { code: 0, data: { count: 141 } } }
  })
  const result = await api.requestBiliJson(signedUrl, 'https://space.bilibili.com/249082219/video')
  assert.equal(result.data.count, 141)
})

test('HTML 412 is retried once and never exposed as a JSON parser error', async () => {
  let calls = 0
  const api = await transport(async () => { calls++; return { status: 412, data: '<!DOCTYPE html>blocked' } })
  await assert.rejects(api.requestBiliJson(signedUrl), error => error.status === 412 && /HTTP 412/.test(error.message) && !/Unexpected token/.test(error.message))
  assert.equal(calls, 2)
})

test('temporary network and application failures can recover without unbounded retries', async () => {
  for (const first of [new Error('offline'), { status: 200, data: { code: -352, message: '风控校验失败' } }, { status: 200, data: '<html>unexpected' }]) {
    let calls = 0
    const api = await transport(async () => {
      if (++calls === 1) { if (first instanceof Error) throw first; return first }
      return { status: 200, data: '{"code":0,"data":{"ok":true}}' }
    })
    assert.equal((await api.requestBiliJson(signedUrl)).data.ok, true)
    assert.equal(calls, 2)
  }
})

test('permission failures are not retried and anonymous nav metadata is preserved', async () => {
  let calls = 0
  const denied = await transport(async () => { calls++; return { status: 403, data: '<html>forbidden' } })
  await assert.rejects(denied.requestBiliJson(signedUrl), /HTTP 403/)
  assert.equal(calls, 1)
  const nav = await transport(async () => ({ status: 200, data: { code: -101, data: { wbi_img: {} } } }))
  assert.equal((await nav.requestBiliJson(signedUrl)).code, -101)
})

test('desktop uses browser cookies and retains the original signed URL', async () => {
  const api = await transport(() => { throw Error('Desktop must not call native HTTP') }, { native: false,
    fetch: async (url, options) => {
      assert.equal(url, signedUrl)
      assert.equal(options.credentials, 'include')
      return new Response('{"code":0,"data":{"ok":true}}')
    },
  })
  assert.equal((await api.requestBiliJson(signedUrl)).data.ok, true)
})
