import { useState } from 'react'
import { motion } from 'framer-motion'
import { useBackHandler } from '@/hooks/useBackHandler'

/**
 * 歌单新建/编辑弹窗。
 * mode = 'create' 时创建；mode = 'edit' 时预填并保存修改。
 */
export default function PlaylistDialog({
  mode = 'create',
  initialName = '',
  initialDescription = '',
  onClose,
  onSubmit,
}: {
  mode?: 'create' | 'edit'
  initialName?: string
  initialDescription?: string
  onClose: () => void
  onSubmit: (input: { name: string; description?: string }) => void
}) {
  useBackHandler(onClose)

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription)
  const trimmedName = name.trim()
  const isEdit = mode === 'edit'

  const submit = () => {
    if (!trimmedName) return
    onSubmit({ name: trimmedName, description: description.trim() || undefined })
  }

  return (
    <motion.div
      className="bl-modal"
      role="dialog"
      aria-label={isEdit ? '编辑歌单' : '新建歌单'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <motion.div
        className="bl-mdl"
        initial={{ opacity: 0, y: 18, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 18, scale: 0.97 }}
        transition={{ type: 'spring', stiffness: 380, damping: 34 }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h3>{isEdit ? '编辑歌单' : '新建歌单'}</h3>

        <label className="bl-field">
          <span>歌单名</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) submit() }}
            placeholder="例如：深夜循环"
            autoFocus
          />
        </label>

        <label className="bl-field">
          <span>描述</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="可选，写一点这个歌单的氛围"
            rows={3}
          />
        </label>

        <div className="bl-mdl__btns">
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" className="is-pri" onClick={submit} disabled={!trimmedName}>
            {isEdit ? '保存' : '创建'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  )
}
