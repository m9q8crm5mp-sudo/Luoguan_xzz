// pages/tongue/tongue.ts
import { uploadFile } from '../../utils/request'

type Status = 'guide' | 'uploading' | 'buffering' | 'done' | 'error'

interface LabelRow {
  name: string
  pct: string
  positive: boolean
}

Page({
  data: {
    sessionId: '',
    status: 'guide' as Status,
    tongueImage: '',
    errorMsg: '',
    // 结果
    modelReady: false,
    modelName: '',
    positiveLabels: [] as string[],
    labelsArray: [] as LabelRow[],
    dominantColor: '',
    furPct: '0.0',
    suggestions: [] as string[],
    warning: '',
  },

  onLoad(options: any) {
    const sessionId = options.sessionId || ''
    this.setData({ sessionId })
  },

  onTakePhoto() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      camera: 'back',
      success: (res) => {
        const filePath = res.tempFiles[0].tempFilePath
        this.setData({ tongueImage: filePath, status: 'uploading', errorMsg: '' })
        this.doUpload(filePath)
      },
    })
  },

  doUpload(filePath: string) {
    const { sessionId } = this.data
    uploadFile({
      url: '/api/tongue/upload',
      filePath,
      name: 'file',
      formData: sessionId ? { session_id: sessionId } : {},
    }).then((res: any) => {
      // uploadFile success handler returns raw string; parse it
      let body: any
      try { body = typeof res === 'string' ? JSON.parse(res) : res } catch { body = res }

      if (body && body.code === 0) {
        // v2：跳到 60s 等待页（mode=inquiry-prep），后台并行调 /api/inquiry/plan
        // 拿到个性化题目后再进入问诊页。
        this.setData({ status: 'buffering' })
        setTimeout(() => {
          wx.redirectTo({
            url: `/pages/wait/wait?sessionId=${sessionId}&mode=inquiry-prep`,
          })
        }, 500)
      } else {
        this.setData({ status: 'error', errorMsg: (body && body.message) || '分析失败，请重试' })
      }
    }).catch(() => {
      this.setData({ status: 'error', errorMsg: '网络错误，请检查连接后重试' })
    })
  },

  onRetake() {
    this.setData({ status: 'guide', tongueImage: '', errorMsg: '' })
  },

  onNext() {
    const { sessionId } = this.data
    wx.navigateTo({ url: `/pages/inquiry/inquiry?sessionId=${sessionId}` })
  },
})
