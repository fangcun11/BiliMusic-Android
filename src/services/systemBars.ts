import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'

/**
 * 系统栏（状态栏 / 导航条）图标深浅。
 * 只在原生壳里生效：网页与 Electron 没有系统栏，直接跳过。
 *
 * 约定：dark=true 表示页面底色是深的，需要浅色图标（SystemBarsStyle.Dark）。
 */
let last: boolean | null = null

export function syncSystemBars(dark: boolean) {
  if (!Capacitor.isNativePlatform()) return
  if (last === dark) return
  last = dark
  void SystemBars.setStyle({
    style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
  }).catch(() => {
    // 老版本壳或插件缺失时静默降级，不影响页面
    last = null
  })
}

/** 按当前页面底色推一次，用于路由切换后的兜底 */
export function syncSystemBarsWithTheme(extraDark = false) {
  const themed = document.documentElement.getAttribute('data-theme') === 'dark'
  syncSystemBars(extraDark || themed)
}
