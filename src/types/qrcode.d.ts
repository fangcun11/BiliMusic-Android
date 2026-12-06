declare module 'qrcode' {
  interface QrCodeOptions {
    width?: number
    margin?: number
    errorCorrectionLevel?: 'low' | 'medium' | 'quartile' | 'high'
    color?: { dark?: string; light?: string }
  }
  const QRCode: {
    toDataURL(text: string, options?: QrCodeOptions): Promise<string>
    toCanvas(canvas: HTMLCanvasElement, text: string, options?: QrCodeOptions): Promise<void>
  }
  export default QRCode
}
