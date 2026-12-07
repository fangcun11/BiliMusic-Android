import { useRef, useState } from 'react'
import { Check, FolderPlus, GripVertical, ListChecks, Trash2, X } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useAddToPlaylist } from '@/contexts/AddToPlaylistContext'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { Cover, Empty, Equalizer } from '@/components/bili/ui'
import { confirmAction } from '@/components/bili/Confirm'
import { formatDuration } from '@/utils/format'
import type { Track } from '@/types'

/** 播放队列：多选、拖拽排序、清空、创建为歌单。 */
export default function QueueList() {
  const player = usePlayer()
  const { openAddTracksToPlaylist } = useAddToPlaylist()
  const { openMenu } = useTrackMenu()
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const queue = player.queue
  const currentId = player.currentTrack?.id
  const selectableIds = queue.filter(track => track.id !== currentId).map(track => track.id)
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.has(id))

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

  if (!queue.length) {
    return <Empty icon={<ListChecks size={22} />} title="播放队列是空的" desc="从任意列表点击歌曲播放，之后会出现在这里。" />
  }

  return (
    <div ref={listRef}>
      <div className="bl-q-tools">
        <button
          type="button"
          className={`bl-btn bl-btn--sm ${selecting ? 'bl-btn--pri' : ''}`}
          onClick={() => (selecting ? exitSelect() : setSelecting(true))}
        >
          <ListChecks size={13} />多选
        </button>
        <button
          type="button"
          className="bl-btn bl-btn--sm"
          onClick={() => openAddTracksToPlaylist(queue, '播放队列')}
        >
          <FolderPlus size={13} />创建为歌单
        </button>
        <button
          type="button"
          className="bl-btn bl-btn--sm"
          onClick={() => {
            void confirmAction({
              title: '清空播放队列？',
              desc: '队列里的歌曲会被移除，当前播放也会停止。',
              confirmLabel: '清空',
              danger: true,
            }).then(ok => { if (ok) player.clearQueue() })
          }}
        >
          <Trash2 size={13} />清空队列
        </button>
      </div>

      {queue.map((track, index) => {
        const current = track.id === currentId
        const checked = selected.has(track.id)
        const isOver = overIndex === index && dragIndex !== null && dragIndex !== index
        return (
          <QueueRow
            key={`${track.id}-${index}`}
            track={track}
            index={index}
            current={current}
            playing={player.isPlaying}
            selecting={selecting}
            checked={checked}
            isOver={isOver}
            onPlay={() => {
              if (selecting) toggleSelect(track.id)
              else if (!current) player.playFromQueue(index)
            }}
            onMore={() => openMenu(track, { context: 'queue' })}
            onDragStart={(event) => handlePointerDown(event, index)}
            onDragMove={handlePointerMove}
            onDragEnd={handlePointerUp}
          />
        )
      })}

      {selecting && (
        <div className="bl-selbar">
          <span>已选择 {selected.size} 项</span>
          <button
            type="button"
            className="bl-btn bl-btn--sm"
            onClick={() => setSelected(allSelected ? new Set() : new Set(selectableIds))}
          >
            {allSelected ? '取消全选' : '全选'}
          </button>
          <button
            type="button"
            className="bl-btn bl-btn--sm bl-btn--pri"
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

      <Cover src={track.coverUrl} shape="sq" plain />
      <div className="bl-q-row__main">
        <div className="bl-q-row__tt">{track.title}</div>
        <div className="bl-q-row__mt">{track.artist}</div>
      </div>
      <span className="bl-q-row__du">{formatDuration(track.duration)}</span>
      {!selecting && (
        <button
          type="button"
          className="bl-more"
          aria-label="更多操作"
          onClick={(event) => { event.stopPropagation(); onMore() }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  )
}
