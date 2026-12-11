import { ListOrdered, Repeat, Repeat1, Shuffle } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'

const modes = [
  { label: '顺序播放', icon: ListOrdered, shuffle: false, repeat: 'none' },
  { label: '随机播放', icon: Shuffle, shuffle: true, repeat: 'none' },
  { label: '单曲循环', icon: Repeat1, shuffle: false, repeat: 'one' },
  { label: '列表循环', icon: Repeat, shuffle: false, repeat: 'all' },
] as const

export function usePlaybackMode() {
  const player = usePlayer()
  const index = player.isShuffled ? 1 : modes.findIndex(mode => mode.repeat === player.repeatMode)
  const mode = modes[index] ?? modes[0]
  return {
    key: mode.label,
    Icon: mode.icon,
    label: `播放模式：${mode.label}`,
    active: mode !== modes[0],
    cycle() {
      const next = modes[(index + 1) % modes.length]
      player.setIsShuffled(next.shuffle)
      player.setRepeatMode(next.repeat)
      player.showToast(next.label)
    },
  }
}
