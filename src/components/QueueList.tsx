import { useEffect, useRef, useState } from 'react'
import { Check, Ellipsis, FolderPlus, GripVertical, ListChecks, Trash2, X } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useAddToPlaylist } from '@/contexts/AddToPlaylistContext'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { Empty, Equalizer } from '@/components/bili/ui'
import { confirmAction } from '@/components/bili/Confirm'
import { formatDuration } from '@/utils/format'
import { haptic } from '@/utils/haptics'
import type { Track } from '@/types'

/** 顶部下拉阻尼：offset = limit * pull / (pull + 3 * limit)，与 MeiloX 队列顶部回弹同一曲线 */
const PULL_LIMIT = 88

/** 播放队列页：整页列表，正在播放一行常亮，其余可拖拽排序 / 多选移除。 */
export default function QueueList({ onClose }: { onClose?: () => void }) {
  const player = usePlayer()
  const { openAddTracksToPlaylist } = useAddToPlaylist()
  const { openMenu } = useTrackMenu()
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [pull, setPull] = useState(0)
  const [settling, setSettling] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const pullStart = useRef<number | null>(null)
  const pullArmed = useRef(false)
  const located = useRef(false)

  const queue = player.queue
  const currentId = player.currentTrack?.id
  const selectableIds = queue.filter(track => track.id !== currentId).map(track => track.id)
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.has(id))
  const offset = (PULL_LIMIT * pull) / (pull + 3 * PULL_LIMIT)

  // 打开时把正在播放的一行带到可见区（MeiloX 队列页同样定位到当前曲目）
  useEffect(() => {
    if (located.current) return
    const host = listRef.current
    if (!host) return
    const row = host.querySelector<HTMLElement>('.bl-q-row.is-cur')
    if (!row) return
    located.current = true
    const rowTop = row.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop
    host.scrollTop = Math.max(0, rowTop - host.clientHeight / 2 + row.offsetHeight / 2)
  }, [queue.length])

  const exitSelect = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  const toggleSelect = (id: string) => {
    if (id === currentId) return
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const dragTo = (toIndex: number) => {
    if (dragIndex !== null && dragIndex !== toIndex) player.moveInQueue(dragIndex, toIndex)
    setDragIndex(null)
    setOverIndex(null)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLElement>, index: number) => {
    if (selecting) return
    event.preventDefault()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    setDragIndex(index)
    setOverIndex(index)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (dragIndex === null) return
    const el = document.elementFromPoint(event.clientX, event.clientY)
    const row = el?.closest('[data-qi]') as HTMLElement | null
    if (!row) return
    const over = Number(row.dataset.qi)
    if (!Number.isNaN(over)) setOverIndex(over)
  }

  const handlePointerUp = () => {
    if (dragIndex === null) return
    if (overIndex !== null) dragTo(overIndex)
    else { setDragIndex(null); setOverIndex(null) }
  }

  // 顶部下拉：只在列表已经到顶时接管向下手势，松手回弹
  const onTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const host = listRef.current
    if (!host || host.scrollTop > 0) return
    pullStart.current = event.touches[0].clientY
    setSettling(false)
  }

  const onTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const host = listRef.current
    if (!host || pullStart.current === null || host.scrollTop > 0) return
    const dy = event.touches[0].clientY - pullStart.current
    if (dy <= 0) { setPull(0); pullArmed.current = false; return }
    if (!pullArmed.current && dy >= PULL_LIMIT) { pullArmed.current = true; haptic('tick') }
    else if (pullArmed.current && dy < PULL_LIMIT * 0.6) pullArmed.current = false
    setPull(dy)
  }

  const onTouchEnd = () => {
    pullStart.current = null
    setSettling(true)
    setPull(0)
  }

  if (!queue.length) {
    return (
      <Empty
        icon={<ListChecks size={22} />}
        title="播放队列是空的"
        desc="从任意列表点击歌曲播放，之后会出现在这里。"
      />
    )
  }

  return (
    <div className="bl-qp">
      <div className="bl-qp__hd">
        <div className="bl-qp__tt">
          <b>继续播放</b>
          <span>来自 播放队列 · {queue.length} 首</span>
        </div>
        {onClose && (
          <button type="button" className="bl-qp__close" aria-label="收起播放队列" onClick={onClose}>
            <X size={17} />
          </button>
        )}
      </div>

      <div className="bl-qp__tools">
        <button
          type="button"
          className={selecting ? 'is-on' : ''}
          onClick={() => (selecting ? exitSelect() : setSelecting(true))}
        >
          <ListChecks size={13} />{selecting ? '完成' : '多选'}
        </button>
        <button type="button" onClick={() => openAddTracksToPlaylist(queue, '播放队列')}>
          <FolderPlus size={13} />创建歌单
        </button>
        <button
          type="button"
          onClick={() => {
            void confirmAction({
              title: '清空播放队列？',
              desc: '队列里的歌曲会被移除，当前播放也会停止。',
              confirmLabel: '清空',
              danger: true,
            }).then(ok => { if (ok) player.clearQueue() })
          }}
        >
          <Trash2 size={13} />清空
        </button>
      </div>

      {selecting && (
        <div className="bl-qp__sel">
          <span>已选择 {selected.size} 项</span>
          <button
            type="button"
            onClick={() => setSelected(allSelected ? new Set() : new Set(selectableIds))}
          >
            {allSelected ? '取消全选' : '全选'}
          </button>
          <button
            type="button"
            className="is-pri"
            disabled={selected.size === 0}
            onClick={() => {
              player.removeMultipleFromQueue([...selected])
              exitSelect()
            }}
          >
            移除
          </button>
        </div>
      )}

      <div
        ref={listRef}
        className="bl-qp__list"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div
          className="bl-qp__track"
          style={{
            transform: `translateY(${offset.toFixed(2)}px)`,
            transition: settling ? 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
          }}
        >
          {queue.map((track, index) => (
            <QueueRow
              key={`${track.id}-${index}`}
              track={track}
              index={index}
              current={track.id === currentId}
              playing={player.isPlaying}
              selecting={selecting}
              checked={selected.has(track.id)}
              isOver={overIndex === index && dragIndex !== null && dragIndex !== index}
              onPlay={() => {
                if (selecting) toggleSelect(track.id)
                else if (track.id !== currentId) player.playFromQueue(index)
              }}
              onMore={() => openMenu(track, { context: 'queue' })}
              onDragStart={(event) => handlePointerDown(event, index)}
              onDragMove={handlePointerMove}
              onDragEnd={handlePointerUp}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function QueueRow({
  track,
  index,
  current,
  playing,
  selecting,
  checked,
  isOver,
  onPlay,
  onMore,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  track: Track
  index: number
  current: boolean
  playing: boolean
  selecting: boolean
  checked: boolean
  isOver: boolean
  onPlay: () => void
  onMore: () => void
  onDragStart: (event: React.PointerEvent<HTMLElement>) => void
  onDragMove: (event: React.PointerEvent<HTMLElement>) => void
  onDragEnd: () => void
}) {
  return (
    <div
      className={`bl-q-row ${current ? 'is-cur' : ''} ${isOver ? 'is-over' : ''}`}
      data-qi={index}
      role="button"
      tabIndex={0}
      onClick={onPlay}
      onKeyDown={(event) => { if (event.key === 'Enter') onPlay() }}
    >
      {selecting ? (
        <span className={`bl-ck ${checked ? 'bl-ck--on' : ''} ${current ? 'bl-ck--disabled' : ''}`}>
          {checked && <Check size={12} />}
        </span>
      ) : current ? (
        <span className="bl-q-row__sp" style={{ display: 'grid', placeItems: 'center' }}>
          <Equalizer active={playing} />
        </span>
      ) : (
        <span
          className="bl-q-row__hd"
          aria-label="拖动排序"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <GripVertical size={15} />
        </span>
      )}

      <span className="bl-q-row__cv">
        {track.coverUrl ? <img src={track.coverUrl} alt="" /> : null}
      </span>
      <span className="bl-q-row__main">
        <span className="bl-q-row__tt">{track.title}</span>
        <span className="bl-q-row__mt">{track.artist}</span>
      </span>
      <span className="bl-q-row__du">{formatDuration(track.duration)}</span>
      {!selecting && (
        <button
          type="button"
          className="bl-more bl-q-row__rm"
          aria-label="更多操作"
          onClick={(event) => { event.stopPropagation(); onMore() }}
        >
          <Ellipsis size={16} />
        </button>
      )}
    </div>
  )
}
