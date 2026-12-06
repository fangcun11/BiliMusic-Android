import { useState, useEffect, useCallback, useRef } from 'react'
import { motion } from 'framer-motion'
import { Loader2, Smartphone, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react'
import QRCode from 'qrcode'
import { generateQrCode, pollQrCode } from '@/services/api'
import { useBackHandler } from '@/hooks/useBackHandler'

type QrStatus = 'loading' | 'waiting' | 'scanned' | 'success' | 'expired' | 'error'

interface LoginDialogProps {
  onClose: () => void
  onSuccess: () => void
}

export default function LoginDialog({ onClose, onSuccess }: LoginDialogProps) {
  const [status, setStatus] = useState<QrStatus>('loading')
  const [qrDataUrl, setQrDataUrl] = useState<string>('')
  const [countdown, setCountdown] = useState(180)
  const [errorMsg, setErrorMsg] = useState('')
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useBackHandler(onClose)

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (countdownRef.current) {
      clearInterval(countdownRef.current)
      countdownRef.current = null
    }
  }, [])

  // 轮询扫码状态
  const startPolling = useCallback((key: string) => {
    stopPolling()

    pollTimerRef.current = setInterval(async () => {
      try {
        const result = await pollQrCode(key)

        if (result.status === 0 || result.code === 0) {
          setStatus('success')
          stopPolling()
          setTimeout(() => onSuccess(), 800)
        } else if (result.status === 86090) {
          setStatus('scanned')
        } else if (result.code === 86038 || result.status === 86038) {
          setStatus('expired')
          stopPolling()
        }
      } catch {
        // 网络波动继续轮询，不中断流程
      }
    }, 2000)
  }, [onSuccess, stopPolling])

  // 生成二维码
  const generate = useCallback(async () => {
    setStatus('loading')
    setErrorMsg('')
    setCountdown(180)

    try {
      const data = await generateQrCode()
      const dataUrl = await QRCode.toDataURL(data.url, {
        width: 200,
        margin: 2,
        color: { dark: '#18191C', light: '#FFFFFF' },
      })
      setQrDataUrl(dataUrl)
      setStatus('waiting')
      startPolling(data.qrcodeKey)
    } catch (e: any) {
      setStatus('error')
      setErrorMsg(e.message || '生成二维码失败，请检查网络后重试')
    }
  }, [startPolling])

  // 倒计时
  useEffect(() => {
    if (status !== 'waiting' && status !== 'scanned') return

    countdownRef.current = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          setStatus('expired')
          stopPolling()
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [status, stopPolling])

  // 初始化生成二维码
  useEffect(() => {
    generate()
    return () => stopPolling()
  }, [generate, stopPolling])

  // ESC 关闭
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return (
    <motion.div
      className="bl-modal"
      role="dialog"
      aria-label="B站扫码登录"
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
        <div className="bl-lg">
          <div className="bl-qr">
            {status === 'loading' && <Loader2 size={30} className="bl-spin" style={{ color: 'var(--bl-pink)' }} />}

            {(status === 'waiting' || status === 'scanned') && qrDataUrl && (
              <>
                <img src={qrDataUrl} alt="登录二维码" />
                {status === 'scanned' && (
                  <div className="bl-qr__mask">
                    <Smartphone size={26} />
                    扫码成功
                    <small>请在手机上确认</small>
                  </div>
                )}
              </>
            )}

            {status === 'success' && (
              <div className="bl-qr__state bl-qr__state--ok">
                <CheckCircle2 size={34} />
                登录成功
              </div>
            )}

            {(status === 'expired' || status === 'error') && (
              <div className={`bl-qr__state ${status === 'error' ? 'bl-qr__state--err' : ''}`}>
                <AlertCircle size={34} />
                {status === 'expired' ? '二维码已过期' : (errorMsg || '生成二维码失败')}
                <button type="button" className="bl-btn bl-btn--pri bl-btn--sm" onClick={generate}>
                  <RefreshCw size={13} />刷新
                </button>
              </div>
            )}
          </div>

          <p className="bl-lg__t">
            {status === 'waiting' && '请使用 B站 App 扫码登录'}
            {status === 'scanned' && '已扫码，请在手机上确认'}
            {status === 'loading' && '正在获取二维码…'}
          </p>
          {status === 'waiting' && (
            <p className="bl-lg__s">
              有效期 {Math.floor(countdown / 60)}:{(countdown % 60).toString().padStart(2, '0')}
            </p>
          )}
          <p className="bl-lg__s">B站 App → 我的 → 扫一扫</p>
        </div>
      </motion.div>
    </motion.div>
  )
}
