import { useRef, useState } from 'react'
import { FileDown, FileUp } from 'lucide-react'
import { Btn, Page, PageHeader } from '@/components/bili/ui'
import { createPlaylistsExport, importPlaylistsFromText } from '@/utils/storage'
import { SettingsCard } from './blocks'

/** 歌单迁移：本地 JSON 导出 / 导入 */
export default function TransferSection() {
  const importInputRef = useRef<HTMLInputElement | null>(null)
  const [playlistTransferMessage, setPlaylistTransferMessage] = useState('')

  const exportPlaylists = () => {
    const payload = createPlaylistsExport()
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `bilimusic-playlists-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
    setPlaylistTransferMessage(`已导出 ${payload.playlists.length} 个歌单`)
  }

  const importPlaylists = async (file?: File) => {
    if (!file) return
    try {
      const result = importPlaylistsFromText(await file.text())
      setPlaylistTransferMessage(`已导入 ${result.imported} 个歌单${result.skipped ? `，跳过 ${result.skipped} 个无效项目` : ''}`)
    } catch (error) {
      setPlaylistTransferMessage(error instanceof Error ? error.message : '导入失败，请检查文件格式')
    } finally {
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  return (
    <Page>
      <PageHeader title="歌单迁移" backTo="/settings" />
      <SettingsCard>
        <div className="bl-cell bl-cell--stack">
          <div className="bl-cell__btns">
            <Btn small onClick={exportPlaylists}><FileDown size={13} />导出歌单</Btn>
            <Btn small onClick={() => importInputRef.current?.click()}><FileUp size={13} />导入歌单</Btn>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => void importPlaylists(event.target.files?.[0])}
            />
          </div>
          <p className="bl-hint">导出为 JSON 文件，导入时会跳过同名或无效项目。</p>
          {playlistTransferMessage && <span className="bl-msg">{playlistTransferMessage}</span>}
        </div>
      </SettingsCard>
    </Page>
  )
}
