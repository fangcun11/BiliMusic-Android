import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.hanversion.bilimusic',
  appName: 'BiliMusic',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // 首帧按「内容铺到系统栏下」排版，避免启动时先内缩再撑开
    SystemBars: {
      initialViewportFitValueHint: 'cover',
      hidden: true,
    },
  },
}

export default config
