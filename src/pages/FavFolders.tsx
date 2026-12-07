import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, FolderHeart, Loader2, Lock, LogIn, Music, RotateCw } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { getUserInfo } from '@/services/api'
import { invalidateBiliCookie } from '@/utils/biliRequest'
import { getFavoriteFolders, getFavVideos, type FavMedia, type FavoriteFolder } from '@/services/bilibiliApi'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Btn, Empty, Page, Section, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

/** 收藏夹接口返回的稿件转成播放器用的 Track（不额外拉详情） */
function toTrack(media: FavMedia): Track {
  const bvid = media.bvid || ''
  return {
    id: bvid || `av${media.id}`,
    title: media.title,
    artist: media.upper?.name || 'B站',
    coverUrl: media.cover,
    duration: media.duration || 0,
    videoUrl: bvid ? `https://www.bilibili.com/video/${bvid}` : `https://www.bilibili.com/video/av${media.id}`,
    bvid,
    playCount: media.cnt_info?.play || 0,
    isLiked: false,
  }
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('-101') || message.includes('账号未登录')) return '需要登录 B站账号才能查看收藏夹。'
  if (message.includes('-403')) return '这个收藏夹是私密的，当前账号没有权限。'
  if (message.includes('412')) return '请求被 B站 限流了，稍后重试。'
  return '收藏夹加载失败，检查网络后重试。'
}

export default function FavFolders() {
  const { folderId } = useParams()
  return folderId ? <FavVideos mediaId={folderId} /> : <FavFolderList />
}

/* ---------------- 收藏夹列表 ---------------- */

function FavFolderList() {
  const navigate = useNavigate()
  const [folders, setFolders] = useState<FavoriteFolder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [needLogin, setNeedLogin] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setNeedLogin(false)
    try {
      // 以 nav 接口为准：本地缓存的登录态可能已过期。
      // 冷启动第一次可能因原生 Cookie 尚未就绪而读到未登录，重试一次再下结论。
      invalidateBiliCookie()
      let user = await getUserInfo()
      if (!user.isLogin) {
        await new Promise(resolve => setTimeout(resolve, 600))
        invalidateBiliCookie()
        user = await getUserInfo()
      }
      if (!user.isLogin || !user.mid) {
        setFolders([])
        setNeedLogin(true)
        setError('需要登录 B站账号才能查看收藏夹。')
        return
      }
      const data = await getFavoriteFolders(user.mid)
      setFolders(data.list || [])
    } catch (err) {
      setFolders([])
      setError(errorText(err))
      setNeedLogin(errorText(err).includes('登录'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <Page>
        <div className="bl-fav-loading"><Loader2 size={18} className="bl-spin" />正在读取收藏夹…</div>
      </Page>
    )
  }

  if (error) {
    return (
      <Page>
        <Empty
          icon={<FolderHeart size={22} />}
          title="看不到收藏夹"
          desc={error}
          action={
            <Btn small onClick={() => (needLogin ? navigate('/settings') : void load())}>
              {needLogin ? <><LogIn size={13} />去登录</> : <><RotateCw size={13} />重试</>}
            </Btn>
          }
        />
      </Page>
    )
  }

  if (!folders.length) {
    return (
      <Page>
        <Empty icon={<FolderHeart size={22} />} title="还没有收藏夹" desc="在 B站里收藏视频后，这里会出现对应的收藏夹。" />
      </Page>
    )
  }

  return (
    <Page>
      <Section title={<><FolderHeart size={16} color="var(--bl-pink)" />我的收藏夹</>} count={`${folders.length} 个`}>
        <div className="bl-folder-list">
          {folders.map(folder => {
            const priv = Boolean(folder.attr && folder.attr & 1)
            return (
              <button
                key={folder.id}
                type="button"
                className="bl-folder"
                onClick={() => navigate(`/favs/${folder.id}`, { state: { title: folder.title } })}
              >
                <span className={`bl-folder__ic ${priv ? 'is-private' : ''}`}>
                  <FolderHeart size={22} />
                </span>
                <span className="bl-folder__main">
                  <strong>{folder.title}</strong>
                  <small>
                    {folder.media_count} 个视频
                    {priv ? <> · <Lock size={10} />私密</> : null}
                  </small>
                </span>
                <ChevronRight size={16} className="bl-folder__go" />
              </button>
            )
          })}
        </div>
      </Section>
    </Page>
  )
}

/* ---------------- 收藏夹内容 ---------------- */

function FavVideos({ mediaId }: { mediaId: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  const [items, setItems] = useState<Track[]>([])
  // 收藏夹名由列表页带过来；直接开链接时退回通用标题
  const title = (location.state as { title?: string } | null)?.title || '收藏夹'
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [moreLoading, setMoreLoading] = useState(false)
  const [error, setError] = useState('')

  const pageSize = 20

  const fetchPage = useCallback(async (next: number) => {
    const data = await getFavVideos(mediaId, next, pageSize)
    return data
  }, [mediaId])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    void fetchPage(1)
      .then(data => {
        if (!alive) return
        setItems(data.items.map(toTrack))
        setTotal(data.total)
        setHasMore(data.hasMore)
        setPage(1)
      })
      .catch(err => { if (alive) setError(errorText(err)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [fetchPage])

  const subtitle = useMemo(() => (total ? `共 ${total} 个视频` : `${items.length} 个视频`), [total, items.length])

  const loadMore = async () => {
    if (moreLoading || !hasMore) return
    setMoreLoading(true)
    try {
      const next = page + 1
      const data = await fetchPage(next)
      setItems(prev => [...prev, ...data.items.map(toTrack)])
      setTotal(data.total)
      setHasMore(data.hasMore)
      setPage(next)
    } catch (err) {
      player.showToast(errorText(err))
    } finally {
      setMoreLoading(false)
    }
  }

  return (
    <Page>
      <div className="bl-fav-bar">
        <button type="button" className="bl-fav-back" onClick={() => navigate('/favs')}>
          <ChevronLeft size={18} />收藏夹
        </button>
      </div>

      <Section
        title={<><FolderHeart size={16} color="var(--bl-pink)" />{title}</>}
        count={subtitle}
        actions={items.length ? <ListActions tracks={items} /> : undefined}
      >
        {loading ? (
        <div className="bl-fav-loading"><Loader2 size={18} className="bl-spin" />正在读取…</div>
      ) : error ? (
        <Empty
          icon={<FolderHeart size={22} />}
          title="这个收藏夹打不开"
          desc={error}
          action={<Btn small onClick={() => navigate('/settings')}><Music size={13} />检查登录</Btn>}
        />
      ) : !items.length ? (
        <Empty icon={<FolderHeart size={22} />} title="这里还没有视频" desc="换个收藏夹，或先在 B站里收藏几首。" />
      ) : (
        <>
          <div className="bl-list">
            {items.map((track, index) => (
              <TrackRow
                key={`${track.id}-${index}`}
                track={track}
                index={index + 1}
                current={player.currentTrack?.id === track.id}
                playing={player.isPlaying}
                onPlay={() => player.playNow(track)}
                onMore={() => openMenu(track)}
              />
            ))}
          </div>
          {hasMore && (
            <div className="bl-fav-more">
              <Btn small onClick={() => void loadMore()} disabled={moreLoading}>
                {moreLoading ? <><Loader2 size={13} className="bl-spin" />加载中</> : '加载更多'}
              </Btn>
            </div>
          )}
        </>
        )}
      </Section>
    </Page>
  )
}
