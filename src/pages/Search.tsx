import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  Disc3,
  FolderPlus,
  Guitar,
  Headphones,
  Loader2,
  Mic2,
  Music,
  Music2,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Users,
  Waves,
  X,
} from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useAddToPlaylist } from '@/contexts/AddToPlaylistContext'
import { addSearchHistory, loadRecentTracks, loadSearchHistory } from '@/utils/storage'
import { writeStoredItem } from '@/utils/persistentStorage'
import {
  getUserVideos,
  searchUsers,
  searchVideo,
  type SearchItem,
  type UpVideo,
  type UserResult,
} from '@/services/api'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { useViewMotion } from '@/components/bili/Transitions'
import ListActions from '@/components/bili/ListActions'
import { Btn, Empty, Sheet, Spinner, SubTabs, TrackRow } from '@/components/bili/ui'
import { confirmAction } from '@/components/bili/Confirm'
import { formatCount } from '@/utils/format'
import type { Track } from '@/types'

type SearchType = 'video' | 'user'
type SelectedUser = { mid: number; name: string; avatar: string }
type SearchRouteState = { openArtist?: string }

/** 单曲聚合组：同名投稿归并到一组，组内保持首次出现顺序 */
type SongGroup = { key: string; items: SearchItem[] }

const SEARCH_HISTORY_KEY = 'bilimusic_search_history'

function persistSearchHistory(next: string[]): void {
  try {
    writeStoredItem(SEARCH_HISTORY_KEY, JSON.stringify(next.slice(0, 10)))
  } catch {
    // 存储不可用时保留内存态，不阻断搜索
  }
}

/**
 * 首尾可剥离的修饰词（独立片段精确匹配，大小写不敏感）。
 * 只作为空格 / / · ｜ | 分隔出的整段出现时才剔除，不做前缀或子串匹配。
 */
const SONG_MODIFIER_TOKENS = new Set([
  '官方', '官方版', '官方mv', 'mv',
  '钢琴版', '翻唱', '纯享', '完整版', '原版',
  'live', '现场版', '现场',
  '中字', '字幕',
  '1080p', '4k', 'hd', '高清', '超清', '修复版', '高清修复', '修复', '重制版',
  '无损', '高音质', '伴奏', '片段',
])

/**
 * 歌名归一化：先剥掉【】[]（）() 包裹的修饰，再逐个剥掉位于首尾、
 * 由空格或 / · ｜ | 分隔的修饰词（剥到没有可剥为止），忽略大小写，
 * 最后去除多余空格与标点，用于纯前端同名归并。
 */
function normalizeSongName(title: string): string {
  if (!title) return ''
  const stripped = title
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
  const segments = stripped
    .split(/[\s/·｜|]+/)
    .map(segment => segment.trim())
    .filter(Boolean)
  // 只剥首尾整段命中词表的修饰词，内部片段保留
  while (segments.length > 0 && SONG_MODIFIER_TOKENS.has(segments[0])) segments.shift()
  while (segments.length > 0 && SONG_MODIFIER_TOKENS.has(segments[segments.length - 1])) segments.pop()
  return segments
    .join(' ')
    .replace(/[\s　~!！?？·.,，。、:：;；\-—_/|\\'"“”‘’…]+/g, '')
}

function groupSearchResults(items: SearchItem[]): SongGroup[] {
  const map = new Map<string, SongGroup>()
  for (const item of items) {
    const key = normalizeSongName(item.title) || item.title.trim().toLowerCase()
    const group = map.get(key)
    if (group) {
      if (!group.items.some(entry => entry.bvid === item.bvid)) group.items.push(item)
    } else {
      map.set(key, { key, items: [item] })
    }
  }
  return [...map.values()]
}

function getScrollParent(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll|overlay)/.test(`${style.overflowY}${style.overflow}`)) return node
    node = node.parentElement
  }
  return null
}

function getScrollTargets(element: HTMLElement | null): Array<HTMLElement | Window | Document> {
  const targets: Array<HTMLElement | Window | Document> = [window, document]
  let node = element?.parentElement ?? null
  while (node) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll|overlay)/.test(`${style.overflowY}${style.overflow}`)) targets.push(node)
    node = node.parentElement
  }
  return [...new Set(targets)]
}

function parseDuration(d: string): number {
  if (!d) return 0
  const parts = d.split(':').map(Number)
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return 0
}

function searchItemToTrack(item: SearchItem): Track {
  return {
    id: item.bvid,
    title: item.title,
    artist: item.author,
    coverUrl: item.pic,
    duration: parseDuration(item.duration),
    videoUrl: `https://www.bilibili.com/video/${item.bvid}`,
    bvid: item.bvid,
    playCount: item.play,
    isLiked: false,
  }
}

export default function SearchPage() {
  const location = useLocation()
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  // 子视图（UP 主空间 / 加载中 / 结果 / 空态）统一走全站转场语言：淡入上浮，退出只淡出
  const viewMotion = useViewMotion()
  const [query, setQuery] = useState('')
  const [searchType, setSearchType] = useState<SearchType>('video')
  const [resultType, setResultType] = useState<SearchType>('video')
  const [searchHistory, setSearchHistory] = useState(loadSearchHistory)
  const [recents] = useState<Track[]>(() => loadRecentTracks().slice(0, 10))
  const [hasSearched, setHasSearched] = useState(false)
  const [results, setResults] = useState<SearchItem[]>([])
  const [userResults, setUserResults] = useState<UserResult[]>([])
  const [selectedUser, setSelectedUser] = useState<SelectedUser | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [reachedEnd, setReachedEnd] = useState(false)
  const [totalResults, setTotalResults] = useState(0)
  const [versionsGroup, setVersionsGroup] = useState<SongGroup | null>(null)
  const pageRef = useRef(1)
  const totalPagesRef = useRef(0)
  const currentQueryRef = useRef('')
  const consumedOpenArtistRef = useRef('')
  const pageRootRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const loadingMoreRef = useRef(false)
  const requestRef = useRef(0)

  const clearSearch = useCallback(() => {
    ++requestRef.current
    setLoading(false)
    loadingMoreRef.current = false
    setLoadingMore(false)
    setQuery('')
    setHasSearched(false)
    setResults([])
    setUserResults([])
    setSelectedUser(null)
    setError(null)
    setLoadMoreError(null)
    setReachedEnd(false)
    setTotalResults(0)
    setVersionsGroup(null)
    pageRef.current = 1
    totalPagesRef.current = 0
    currentQueryRef.current = ''
  }, [])

  const executeSearch = useCallback(async (keyword: string, type: SearchType) => {
    if (!keyword.trim()) return
    const normalizedKeyword = keyword.trim()
    setSearchHistory(addSearchHistory(normalizedKeyword))
    const request = ++requestRef.current
    loadingMoreRef.current = false
    setLoadingMore(false)
    setLoading(true)
    setError(null)
    setLoadMoreError(null)
    setReachedEnd(false)
    setSelectedUser(null)
    setVersionsGroup(null)
    setResults([])
    setUserResults([])
    pageRef.current = 1
    totalPagesRef.current = 0
    setTotalResults(0)
    currentQueryRef.current = normalizedKeyword

    try {
      if (type === 'video') {
        const data = await searchVideo(normalizedKeyword, 1)
        if (request !== requestRef.current) return
        setResults(data.items)
        setTotalResults(data.totalResults)
        totalPagesRef.current = data.totalPages
      } else {
        const data = await searchUsers(normalizedKeyword, 1)
        if (request !== requestRef.current) return
        setUserResults(data.items)
        setTotalResults(data.totalResults)
        totalPagesRef.current = data.totalPages
      }
      setResultType(type)
      setHasSearched(true)
    } catch (e: any) {
      if (request === requestRef.current) setError(e.message || '搜索失败')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [])

  const handleSearch = useCallback(async (typeArg?: SearchType) => {
    const keyword = query.trim()
    if (!keyword) return
    await executeSearch(keyword, typeArg ?? searchType)
  }, [executeSearch, query, searchType])

  const switchType = useCallback((type: SearchType) => {
    if (type === searchType) return
    setSearchType(type)
    setSelectedUser(null)
    setVersionsGroup(null)
    setResults([])
    setUserResults([])
    setError(null)
    if (query.trim()) {
      void executeSearch(query.trim(), type)
    } else {
      ++requestRef.current
      setLoading(false)
      setHasSearched(false)
    }
  }, [searchType, query, executeSearch])

  const openArtistSpace = useCallback(async (artistName: string) => {
    const normalizedArtist = artistName.trim()
    if (!normalizedArtist) return
    setSearchHistory(addSearchHistory(normalizedArtist))
    const request = ++requestRef.current
    loadingMoreRef.current = false
    setLoadingMore(false)

    setQuery(normalizedArtist)
    setSearchType('user')
    setResultType('user')
    setLoading(true)
    setError(null)
    setLoadMoreError(null)
    setReachedEnd(false)
    setSelectedUser(null)
    setVersionsGroup(null)
    setResults([])
    setUserResults([])
    setTotalResults(0)
    pageRef.current = 1
    totalPagesRef.current = 0
    currentQueryRef.current = normalizedArtist

    try {
      const data = await searchUsers(normalizedArtist, 1)
      if (request !== requestRef.current) return
      const normalizedLower = normalizedArtist.toLowerCase()
      const best = data.items.find(user => user.name.trim() === normalizedArtist)
        || data.items.find(user => user.name.toLowerCase().includes(normalizedLower))
        || data.items[0]

      setUserResults(data.items)
      setTotalResults(data.totalResults)
      totalPagesRef.current = data.totalPages
      setHasSearched(true)
      if (best) setSelectedUser({ mid: best.mid, name: best.name, avatar: best.avatar })
    } catch (e: any) {
      if (request === requestRef.current) {
        setError(e.message || '搜索作者失败')
        setHasSearched(true)
      }
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const artistName = (location.state as SearchRouteState | null)?.openArtist
    // 页面保活后组件不会重新挂载：离开搜索页时清掉「已消费」标记，下次带同一歌手回来还能再打开
    if (!artistName) {
      consumedOpenArtistRef.current = ''
      return
    }
    if (consumedOpenArtistRef.current === artistName) return
    consumedOpenArtistRef.current = artistName
    void openArtistSpace(artistName)
  }, [location.state, openArtistSpace])

  const loadMore = useCallback(async () => {
    const loadedCount = resultType === 'video' ? results.length : userResults.length
    const hasMore = !reachedEnd && (pageRef.current < totalPagesRef.current || (totalResults > 0 && loadedCount < totalResults))
    if (loading || loadingMore || loadingMoreRef.current || !currentQueryRef.current || !hasMore) return
    loadingMoreRef.current = true
    const request = requestRef.current
    setLoadingMore(true)
    setLoadMoreError(null)
    try {
      const nextPage = pageRef.current + 1
      if (resultType === 'video') {
        const data = await searchVideo(currentQueryRef.current, nextPage)
        if (request !== requestRef.current) return
        pageRef.current = nextPage
        totalPagesRef.current = data.items.length === 0 ? nextPage : data.totalPages
        setTotalResults(data.totalResults)
        if (data.items.length === 0) setReachedEnd(true)
        setResults(prev => [...prev, ...data.items])
      } else {
        const data = await searchUsers(currentQueryRef.current, nextPage)
        if (request !== requestRef.current) return
        pageRef.current = nextPage
        totalPagesRef.current = data.items.length === 0 ? nextPage : data.totalPages
        setTotalResults(data.totalResults)
        if (data.items.length === 0) setReachedEnd(true)
        setUserResults(prev => [...prev, ...data.items])
      }
    } catch (e: any) {
      if (request === requestRef.current) setLoadMoreError(e?.message || '加载更多失败')
    } finally {
      if (request === requestRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [loading, loadingMore, reachedEnd, resultType, results.length, totalResults, userResults.length])

  useEffect(() => {
    const sentinel = sentinelRef.current
    const pageRoot = pageRootRef.current
    if (!sentinel || !hasSearched || selectedUser) return

    const scrollRoot = getScrollParent(sentinel)
    const loadedCount = resultType === 'video' ? results.length : userResults.length
    const canLoadMore = () => {
      const hasMore = !reachedEnd && (pageRef.current < totalPagesRef.current || (totalResults > 0 && loadedCount < totalResults))
      return hasMore && !loading && !loadingMore && !loadingMoreRef.current && !loadMoreError
    }
    const checkNearBottom = () => {
      if (!canLoadMore()) return
      if (pageRoot && scrollRoot) {
        const distance = pageRoot.getBoundingClientRect().bottom - scrollRoot.getBoundingClientRect().bottom
        if (distance < 720) void loadMore()
        return
      }
      if (pageRoot) {
        const distance = pageRoot.getBoundingClientRect().bottom - window.innerHeight
        if (distance < 720) void loadMore()
        return
      }
      const distance = sentinel.getBoundingClientRect().top - window.innerHeight
      if (distance < 720) void loadMore()
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && canLoadMore()) void loadMore()
      },
      { root: scrollRoot, rootMargin: '520px 0px' },
    )
    observer.observe(sentinel)

    const scrollTargets = getScrollTargets(sentinel)
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = window.requestAnimationFrame(() => {
        raf = 0
        checkNearBottom()
      })
    }
    scrollTargets.forEach(target => target.addEventListener('scroll', onScroll, { passive: true, capture: true }))
    window.addEventListener('wheel', onScroll, { passive: true, capture: true })
    window.addEventListener('touchmove', onScroll, { passive: true, capture: true })
    window.addEventListener('resize', onScroll, { passive: true })
    checkNearBottom()
    const interval = window.setInterval(checkNearBottom, 700)

    return () => {
      observer.disconnect()
      scrollTargets.forEach(target => target.removeEventListener('scroll', onScroll, { capture: true }))
      window.removeEventListener('wheel', onScroll, { capture: true })
      window.removeEventListener('touchmove', onScroll, { capture: true })
      window.removeEventListener('resize', onScroll)
      window.clearInterval(interval)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [hasSearched, selectedUser, loading, loadingMore, loadMore, loadMoreError, reachedEnd, resultType, results.length, totalResults, userResults.length])

  // 纯前端聚合：仅对视频结果按归一化歌名归并；追加分页结果时并入已有组，保持首现顺序
  const songGroups = useMemo(() => groupSearchResults(results), [results])

  const removeHistoryItem = useCallback((keyword: string) => {
    setSearchHistory(prev => {
      const next = prev.filter(item => item !== keyword)
      persistSearchHistory(next)
      return next
    })
  }, [])

  const clearHistory = useCallback(async () => {
    const ok = await confirmAction({
      title: '清空搜索历史？',
      desc: '最近搜索的关键词将全部删除。',
      danger: true,
      confirmLabel: '清空',
    })
    if (!ok) return
    persistSearchHistory([])
    setSearchHistory([])
  }, [])

  const hasAnyResults = resultType === 'video' ? results.length > 0 : userResults.length > 0
  const loadedCount = resultType === 'video' ? results.length : userResults.length
  const hasMoreResults = hasAnyResults && !reachedEnd && (pageRef.current < totalPagesRef.current || (totalResults > 0 && loadedCount < totalResults))

  return (
    <div ref={pageRootRef} className="bl-srch">
      <i className="bl-srch-scrim" aria-hidden />
      <div className="am-head"><h1>搜索</h1></div>
      <div className="bl-srch-top">
        <div className="bl-srch-in">
          {loading ? <Loader2 size={15} className="bl-spin" /> : <Search size={15} />}
          <input
            type="text"
            aria-label="搜索关键词"
            autoComplete="off"
            enterKeyHint="search"
            placeholder={searchType === 'video' ? '歌曲、艺人、视频' : 'UP 主、音乐人、频道'}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) void handleSearch()
            }}
          />
          {query && (
            <button type="button" className="bl-srch-x" aria-label="清空" onClick={clearSearch}>
              <X size={11} />
            </button>
          )}
        </div>
        <button type="button" className="bl-srch-go" onClick={() => void handleSearch()}>搜索</button>
      </div>

      <SubTabs
        tabs={[{ value: 'video' as SearchType, label: '视频' }, { value: 'user' as SearchType, label: 'UP主' }]}
        value={searchType}
        onChange={switchType}
      />

      {error && (
        <div className="bl-res-head" style={{ color: 'var(--bl-red)' }}>
          <span>{error}</span>
          <button type="button" className="bl-btn bl-btn--sm" onClick={() => setError(null)}>关闭</button>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {selectedUser ? (
          <motion.div key="user-space" {...viewMotion}>
            <UserSpaceView user={selectedUser} onBack={() => setSelectedUser(null)} />
          </motion.div>
        ) : loading ? (
          <motion.div key="loading" {...viewMotion}>
            <div className="bl-res-head"><span>正在搜索</span><span /></div>
            <SkeletonRows />
          </motion.div>
        ) : hasSearched ? (
          <motion.section key={`${resultType}-${currentQueryRef.current}`} {...viewMotion}>
            <div className="bl-res-head">
              <span>“{currentQueryRef.current}”</span>
              <span>
                {hasAnyResults
                  ? resultType === 'video'
                    ? `找到 ${totalResults.toLocaleString()} 条视频`
                    : `${totalResults.toLocaleString()} 位 UP 主`
                  : '无结果'}
              </span>
            </div>

            {resultType === 'user' ? (
              userResults.map(user => (
                <button
                  key={user.mid}
                  type="button"
                  className="bl-user-row"
                  onClick={() => setSelectedUser({ mid: user.mid, name: user.name, avatar: user.avatar })}
                >
                  <span className="bl-user-row__av">
                    {user.avatar ? <img src={user.avatar} alt="" loading="lazy" /> : <Users size={20} />}
                  </span>
                  <span className="bl-user-row__main">
                    <span className="bl-user-row__nm" style={{ display: 'block' }}>{user.name}</span>
                    <span className="bl-user-row__mt" style={{ display: 'block' }}>
                      {formatCount(user.fans)}粉丝 · {user.videoCount}个视频
                    </span>
                    {user.sign && <span className="bl-user-row__sg" style={{ display: 'block' }}>{user.sign}</span>}
                  </span>
                  <span className="bl-user-row__go">进入主页<ChevronRight size={14} /></span>
                </button>
              ))
            ) : (
              <>
                <div className="bl-optbar">
                  <ListActions tracks={results.map(searchItemToTrack)} />
                </div>
                <div className="bl-list">
                  {songGroups.map(group => {
                    const first = group.items[0]
                    const track = searchItemToTrack(first)
                    return (
                      <GroupRow
                        key={first.bvid || first.aid || group.key}
                        group={group}
                        onMore={() => openMenu(track)}
                        onShowVersions={() => setVersionsGroup(group)}
                      />
                    )
                  })}
                </div>
              </>
            )}

            {!hasAnyResults && (
              <Empty
                icon={resultType === 'video' ? <Music size={22} /> : <Users size={22} />}
                title="没有找到结果"
                desc="换一个关键词再试试。"
              />
            )}

            <div ref={sentinelRef} style={{ height: 1 }} />
            {loadingMore ? (
              <div style={{ padding: 16, display: 'grid', placeItems: 'center' }}><Spinner /></div>
            ) : loadMoreError && hasAnyResults ? (
              <div style={{ padding: 12, display: 'grid', placeItems: 'center' }}>
                <button type="button" className="bl-loadmore" onClick={() => void loadMore()}>
                  {loadMoreError}，点击重试
                </button>
              </div>
            ) : hasMoreResults ? (
              <div style={{ padding: 12, display: 'grid', placeItems: 'center' }}>
                <button type="button" className="bl-loadmore" onClick={() => void loadMore()}>继续加载更多</button>
              </div>
            ) : hasAnyResults ? (
              <p className="bl-note">
                已加载全部 {totalResults.toLocaleString()} {resultType === 'video' ? '条视频' : '位 UP 主'}
              </p>
            ) : null}
          </motion.section>
        ) : (
          <motion.div key="empty" {...viewMotion}>
            <SearchLanding
              history={searchHistory}
              recents={recents}
              onSearch={(keyword) => { setQuery(keyword); void executeSearch(keyword, searchType) }}
              onRemove={removeHistoryItem}
              onClear={() => void clearHistory()}
              onPlay={(track) => player.playNow(track)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <Sheet
        open={versionsGroup !== null}
        title={versionsGroup ? searchItemToTrack(versionsGroup.items[0]).title : ''}
        subtitle={versionsGroup ? `共 ${versionsGroup.items.length} 个版本` : ''}
        onClose={() => setVersionsGroup(null)}
      >
        <div className="bl-list">
          {versionsGroup?.items.map((item, index) => {
            const track = searchItemToTrack(item)
            return (
              <VersionRow
                key={item.bvid || item.aid || index}
                item={item}
                onPlay={() => { player.playNow(track); setVersionsGroup(null) }}
                onMore={() => openMenu(track)}
              />
            )
          })}
        </div>
      </Sheet>
    </div>
  )
}

function GroupRow({ group, onMore, onShowVersions }: {
  group: SongGroup
  onMore: () => void
  onShowVersions: () => void
}) {
  const player = usePlayer()
  const first = group.items[0]
  const track = searchItemToTrack(first)
  const multi = group.items.length > 1
  return (
    <TrackRow
      track={track}
      current={player.currentTrack?.id === track.id}
      playing={player.isPlaying}
      subtitle={
        multi ? (
          <span className="bl-srch-verline">
            <span>{first.author}</span>
            <button
              type="button"
              className="bl-srch-ver"
              aria-label={`查看 ${group.items.length} 个版本`}
              onClick={(event) => { event.stopPropagation(); onShowVersions() }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
              }}
            >
              {group.items.length} 个版本
            </button>
          </span>
        ) : first.author
      }
      onPlay={() => player.playNow(track)}
      onMore={onMore}
    />
  )
}

function VersionRow({ item, onPlay, onMore }: {
  item: SearchItem
  onPlay: () => void
  onMore: () => void
}) {
  const player = usePlayer()
  const track = searchItemToTrack(item)
  return (
    <TrackRow
      track={track}
      current={player.currentTrack?.id === track.id}
      playing={player.isPlaying}
      subtitle={item.author}
      onPlay={onPlay}
      onMore={onMore}
    />
  )
}

function VideoRow({ track, onMore }: { track: Track; onMore: () => void }) {
  const player = usePlayer()
  return (
    <TrackRow
      track={track}
      current={player.currentTrack?.id === track.id}
      playing={player.isPlaying}
      onPlay={() => player.playNow(track)}
      onMore={onMore}
    />
  )
}

function SkeletonRows() {
  return (
    <div className="bl-list">
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={index} className="bl-skel">
          <i style={{ width: 128, height: 72, borderRadius: 8 }} />
          <div style={{ flex: 1 }}>
            <i style={{ height: 13, width: '76%' }} />
            <i style={{ height: 11, width: '40%', marginTop: 8 }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 浏览分类：对齐 MeiloX SearchCategoryCard 的渐变磁贴，点击等价于用该词搜索（复用既有搜索玩法） */
const SEARCH_CATEGORIES: Array<{ label: string; from: string; to: string; icon: ReactNode }> = [
  { label: '华语', from: '#158CBA', to: '#45D6C6', icon: <Music2 size={56} strokeWidth={2.2} /> },
  { label: '欧美', from: '#1776D2', to: '#55B4FF', icon: <Waves size={56} strokeWidth={2.2} /> },
  { label: '日语', from: '#E4568E', to: '#FFA4C5', icon: <Sparkles size={56} strokeWidth={2.2} /> },
  { label: '韩语', from: '#7E55D9', to: '#C185FF', icon: <Sparkles size={56} strokeWidth={2.2} /> },
  { label: '粤语', from: '#008B8B', to: '#43D6B2', icon: <Radio size={56} strokeWidth={2.2} /> },
  { label: 'ACG', from: '#E34B74', to: '#FFA14A', icon: <Star size={56} strokeWidth={2.2} /> },
  { label: '古风', from: '#8B633B', to: '#D5A86A', icon: <Music size={56} strokeWidth={2.2} /> },
  { label: '电音', from: '#3155C6', to: '#4AC4FF', icon: <Disc3 size={56} strokeWidth={2.2} /> },
  { label: '说唱', from: '#46318A', to: '#8F68DC', icon: <Mic2 size={56} strokeWidth={2.2} /> },
  { label: '摇滚', from: '#B92B27', to: '#EB5757', icon: <Guitar size={56} strokeWidth={2.2} /> },
  { label: '民谣', from: '#458C4B', to: '#9CCB5B', icon: <Headphones size={56} strokeWidth={2.2} /> },
  { label: '纯音乐', from: '#40506C', to: '#7D9BC7', icon: <Music2 size={56} strokeWidth={2.2} /> },
]

function SearchLanding({
  history,
  recents,
  onSearch,
  onRemove,
  onClear,
  onPlay,
}: {
  history: string[]
  recents: Track[]
  onSearch: (keyword: string) => void
  onRemove: (keyword: string) => void
  onClear: () => void
  onPlay: (track: Track) => void
}) {
  const [showAll, setShowAll] = useState(false)
  const canExpand = history.length > 5 && !showAll
  const rows = showAll ? history : history.slice(0, 5)

  return (
    <div className="am-srch-land">
      {history.length > 0 && (
        <section className="am-srch-sec">
          <div className="am-srch-sec__hd">
            <h2>最近搜索</h2>
            <button type="button" className="am-srch-sec__act" onClick={onClear}>清空</button>
          </div>
          <div className="am-glist">
            {rows.map(keyword => (
              <div
                key={keyword}
                className="am-grow"
                role="button"
                tabIndex={0}
                onClick={() => onSearch(keyword)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSearch(keyword) }
                }}
              >
                <span className="am-grow__ic"><Clock size={15} /></span>
                <span className="am-grow__t">{keyword}</span>
                <button
                  type="button"
                  className="am-grow__x"
                  aria-label={`删除历史记录：${keyword}`}
                  onClick={(event) => { event.stopPropagation(); onRemove(keyword) }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {canExpand && (
              <button type="button" className="am-grow am-grow--more" onClick={() => setShowAll(true)}>
                显示全部
              </button>
            )}
          </div>
        </section>
      )}

      {recents.length > 0 && (
        <section className="am-srch-sec">
          <div className="am-srch-sec__hd">
            <h2>最近播放</h2>
          </div>
          <div className="am-hrow">
            {recents.map(track => (
              <button key={track.id} type="button" className="am-hcard" onClick={() => onPlay(track)}>
                <span className="am-hcard__cv">
                  {track.coverUrl ? <img src={track.coverUrl} alt="" loading="lazy" /> : null}
                </span>
                <span className="am-hcard__t">{track.title}</span>
                <span className="am-hcard__s">{track.artist}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="am-srch-sec">
        <div className="am-srch-sec__hd">
          <h2>浏览分类</h2>
        </div>
        <div className="am-cats">
          {SEARCH_CATEGORIES.map(item => (
            <button
              key={item.label}
              type="button"
              className="am-cat"
              style={{ backgroundImage: `linear-gradient(135deg, ${item.from}, ${item.to})` }}
              onClick={() => onSearch(item.label)}
            >
              <span className="am-cat__gl">{item.icon}</span>
              <span className="am-cat__t">{item.label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

function UserSpaceView({ user, onBack }: { user: SelectedUser; onBack: () => void }) {
  const { openAddTracksToPlaylist } = useAddToPlaylist()
  const { showToast } = usePlayer()
  const { openMenu } = useTrackMenu()
  const [videos, setVideos] = useState<UpVideo[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [source, setSource] = useState<'space' | 'search'>('space')
  const pageRef = useRef(1)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const requestRef = useRef(0)
  const loadingMoreRef = useRef(false)
  const collectingRef = useRef<AbortController | null>(null)
  const [collectingCount, setCollectingCount] = useState<number | null>(null)

  const load = useCallback(async () => {
    const request = ++requestRef.current
    collectingRef.current?.abort()
    collectingRef.current = null
    setCollectingCount(null)
    loadingMoreRef.current = false
    setLoadingMore(false)
    setLoadMoreError(null)
    setLoading(true)
    setError(null)
    pageRef.current = 1
    try {
      const data = await getUserVideos(user.mid, 1, 30, user.name)
      if (request !== requestRef.current) return
      setVideos(data.items)
      setTotal(data.total)
      setHasMore(data.hasMore)
      setSource(data.source || 'space')
    } catch (e: any) {
      if (request === requestRef.current) setError(e.message || '加载失败')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [user.mid, user.name])

  useEffect(() => {
    void load()
    return () => {
      ++requestRef.current
      collectingRef.current?.abort()
    }
  }, [load])

  const loadMore = useCallback(async () => {
    if (loading || loadingMoreRef.current || collectingRef.current || !hasMore) return
    const request = requestRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(null)
    try {
      const nextPage = pageRef.current + 1
      const data = await getUserVideos(user.mid, nextPage, 30, user.name)
      if (request !== requestRef.current) return
      if ((data.source || 'space') !== source) throw Error('投稿来源发生变化，请返回 UP 主空间后重试')
      pageRef.current = nextPage
      setVideos(prev => {
        const seen = new Set(prev.map(video => video.bvid))
        return [...prev, ...data.items.filter(video => !seen.has(video.bvid))]
      })
      setHasMore(data.hasMore)
    } catch (error) {
      if (request === requestRef.current) setLoadMoreError(error instanceof Error ? error.message : '加载更多失败')
    } finally {
      if (request === requestRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [loading, hasMore, source, user.mid, user.name])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting && !loadMoreError && source === 'space') void loadMore() },
      { rootMargin: '240px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [loadMore, videos.length, loadMoreError, source])

  const toTrack = useCallback((video: UpVideo): Track => ({
    id: video.bvid,
    title: video.title,
    artist: user.name,
    coverUrl: video.coverUrl,
    duration: video.duration,
    videoUrl: `https://www.bilibili.com/video/${video.bvid}`,
    bvid: video.bvid,
    playCount: video.play,
    isLiked: false,
  }), [user.name])

  const createPlaylistFromResults = async () => {
    if (collectingRef.current) {
      collectingRef.current.abort()
      collectingRef.current = null
      setCollectingCount(null)
      return
    }
    if (loadingMoreRef.current || !videos.length) return

    const collection = new AbortController()
    collectingRef.current = collection
    const collected = new Map(videos.map(video => [video.bvid, video]))
    let page = pageRef.current
    let more = hasMore
    try {
      while (more) {
        setCollectingCount(collected.size)
        const data = await getUserVideos(user.mid, ++page, 30, user.name)
        if (collection.signal.aborted) return
        if ((data.source || 'space') !== source) throw Error('投稿来源发生变化，请返回 UP 主空间后重试')
        const count = collected.size
        for (const video of data.items) if (!collected.has(video.bvid)) collected.set(video.bvid, video)
        // 回退搜索会按 UID 过滤，空页也可能还有后续结果。
        if (source === 'space' && data.hasMore && collected.size === count) throw Error('本页没有新的投稿，请重试')
        more = data.hasMore
      }
      openAddTracksToPlaylist([...collected.values()].map(toTrack), `${user.name}的投稿`)
    } catch (error) {
      if (!collection.signal.aborted) showToast(error instanceof Error ? error.message : '读取投稿失败，请重试')
    } finally {
      if (collectingRef.current === collection) {
        collectingRef.current = null
        setCollectingCount(null)
      }
    }
  }

  return (
    <div>
      <div className="bl-us-hd">
        <button type="button" className="bl-srch-back" aria-label="返回" onClick={onBack} style={{ marginLeft: -6 }}>
          <ArrowLeft size={18} />
        </button>
        <span className="bl-us-hd__av">
          {user.avatar ? <img src={user.avatar} alt="" /> : <Users size={22} />}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="bl-us-hd__nm" style={{ display: 'block' }}>{user.name}</span>
          <span className="bl-us-hd__mt" style={{ display: 'block' }}>
            {source === 'search'
              ? `投稿接口暂不可用，显示搜索结果中的本人投稿（${videos.length} 条）`
              : total > 0 ? `共 ${total.toLocaleString()} 个投稿` : 'UP主空间'}
          </span>
        </span>
      </div>

      <div className="bl-sec">
        <h2 className="bl-sec__t"><span>投稿</span><em className="bl-sec__cnt">{videos.length}</em></h2>
        <div className="bl-sec__acts">
          <ListActions tracks={videos.map(toTrack)}>
            <Btn small onClick={createPlaylistFromResults} disabled={loadingMore && collectingCount === null}>
              {collectingCount === null ? <FolderPlus size={13} /> : <Loader2 size={13} className="bl-spin" />}
              {collectingCount === null ? '创建为歌单' : `取消（${collectingCount}）`}
            </Btn>
          </ListActions>
        </div>
      </div>

      {loading ? <SkeletonRows /> : error ? (
        <Empty
          icon={<RefreshCw size={22} />}
          title={error}
          desc="稍后再试或重新加载。"
          action={<button type="button" className="bl-btn bl-btn--pri" onClick={() => void load()}>重试</button>}
        />
      ) : (
        <>
          <div className="bl-list">
            {videos.map(video => {
              const track = toTrack(video)
              return (
                <VideoRow key={video.bvid} track={track} onMore={() => openMenu(track)} />
              )
            })}
          </div>

          <div ref={sentinelRef} style={{ height: 1 }} />
          {loadingMore && <div style={{ padding: 16, display: 'grid', placeItems: 'center' }}><Spinner /></div>}
          {loadMoreError && (
            <div style={{ padding: 12, display: 'grid', placeItems: 'center' }}>
              <button type="button" className="bl-loadmore" onClick={() => void loadMore()}>{loadMoreError}，点击重试</button>
            </div>
          )}
          {hasMore && !loadingMore && !loadMoreError && source === 'search' && (
            <div style={{ padding: 12, display: 'grid', placeItems: 'center' }}>
              <button type="button" className="bl-loadmore" onClick={() => void loadMore()}>继续加载更多</button>
            </div>
          )}
          {!hasMore && videos.length > 0 && (
            <p className="bl-note">
              {source === 'search' ? `已到搜索结果末尾，共加载 ${videos.length} 条` : `已加载全部 ${total.toLocaleString()} 个投稿`}
            </p>
          )}
        </>
      )}
    </div>
  )
}
