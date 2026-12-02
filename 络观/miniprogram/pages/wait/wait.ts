// pages/wait/wait.ts
// 通用优雅等待页：两种模式
//   mode=meridian      → 40 秒（每秒 +2.5%），仅展示进度，不调任何接口
//   mode=inquiry-prep  → 60 秒（每秒 +1.667%），后台并行调 /api/inquiry/plan
//                        本页结束时跳转到 inquiry 页，并把题目放在 storage 里
import { BASE_URL } from '../../utils/request'

type WaitMode = 'meridian' | 'inquiry-prep'

interface WaitOptions {
  sessionId: string
  mode: WaitMode
  nextUrl: string         // 等待结束后跳转的目标
}

const TICK_MS = 100        // 进度刷新粒度：100ms
const HOLD_AT_95 = true    // 后端没回来时进度条停在 95%

Page({
  data: {
    sessionId: '',
    mode: 'meridian' as WaitMode,
    nextUrl: '',
    durationMs: 40000,
    elapsedMs: 0,
    progress: 0,            // 0~100
    title: '正在等待经脉报告生成',
    subTitle: '请稍安勿躁',
    tips: [] as string[],
    tipIdx: 0,
    currentTip: '',
    done: false,
  },

  _timer: null as any,
  _tipTimer: null as any,
  _planReady: false,        // mode=inquiry-prep 时后端是否已返回 plan
  _planFetching: false,

  onLoad(options: any) {
    const sessionId: string = options.sessionId || ''
    const mode: WaitMode = (options.mode === 'inquiry-prep') ? 'inquiry-prep' : 'meridian'
    const nextUrl: string = options.nextUrl || (mode === 'meridian'
      ? `/pages/tongue/tongue?sessionId=${sessionId}`
      : `/pages/inquiry/inquiry?sessionId=${sessionId}`)

    const isInquiry = mode === 'inquiry-prep'
    const durationMs = isInquiry ? 60000 : 40000

    const baseTips = [
      '正在等待经脉报告生成',
      '后台同步约需 1 分钟，您可以放松一下',
      '建议保持端正坐姿、双脚平放',
      '深呼吸三次，让身体回到放松状态',
    ]
    const inquiryExtra = '正在针对您的报告信息个性化准备问诊内容'

    this.setData({
      sessionId,
      mode,
      nextUrl,
      durationMs,
      title: isInquiry ? '正在准备个性化问诊' : '正在等待经脉报告生成',
      subTitle: isInquiry ? '后台已在分析您的报告，请稍候' : '请稍安勿躁',
      tips: isInquiry ? [inquiryExtra, ...baseTips] : baseTips,
      currentTip: isInquiry ? inquiryExtra : baseTips[0],
    })

    this._start()
    if (isInquiry) {
      this._fetchPlan()
    }
  },

  onUnload() {
    if (this._timer) { clearInterval(this._timer); this._timer = null }
    if (this._tipTimer) { clearInterval(this._tipTimer); this._tipTimer = null }
  },

  _start() {
    const startedAt = Date.now()
    this._timer = setInterval(() => {
      if (this.data.done) return
      const elapsedMs = Date.now() - startedAt
      const ratio = Math.min(1, elapsedMs / this.data.durationMs)
      // 后端慢且仍未就绪时停 95% 等待
      let progress = Math.round(ratio * 100)
      if (this.data.mode === 'inquiry-prep' && progress >= 95 && !this._planReady && HOLD_AT_95) {
        progress = 95
      }
      this.setData({ elapsedMs, progress })
      // 时间到 + （inquiry-prep 模式下）plan 也就绪，则结束
      const timeUp = elapsedMs >= this.data.durationMs
      const canFinish = this.data.mode === 'meridian' ? timeUp : (timeUp && this._planReady)
      if (canFinish) this._finish()
      // 兜底：inquiry-prep 模式如果 plan 持续没回，最多再宽限 30s 后强制走（fallback 题）
      if (this.data.mode === 'inquiry-prep' && elapsedMs >= this.data.durationMs + 30000) {
        this._finish()
      }
    }, TICK_MS) as unknown as any

    // 温馨提示轮播：每 4.5s 换一条
    this._tipTimer = setInterval(() => {
      if (this.data.done) return
      const next = (this.data.tipIdx + 1) % this.data.tips.length
      this.setData({ tipIdx: next, currentTip: this.data.tips[next] })
    }, 4500) as unknown as any
  },

  _finish() {
    if (this.data.done) return
    this.setData({ done: true, progress: 100 })
    if (this._timer) { clearInterval(this._timer); this._timer = null }
    if (this._tipTimer) { clearInterval(this._tipTimer); this._tipTimer = null }
    setTimeout(() => {
      wx.redirectTo({ url: this.data.nextUrl })
    }, 350)
  },

  _fetchPlan() {
    // v3：mode=inquiry-prep 时不再调 inquiry/plan，而是预启动 chat 拿首句问题。
    if (this._planFetching) return
    this._planFetching = true
    const token = wx.getStorageSync('token') as string
    wx.request({
      url: BASE_URL + '/api/inquiry/chat/start',
      method: 'POST',
      header: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
      },
      data: { session_id: this.data.sessionId },
      timeout: 90000,
      success: (res: any) => {
        const body = res && res.data
        if (body && body.code === 0 && body.data) {
          // 缓存首句 AI 问题，inquiry 页直接读取，避免再调一次
          wx.setStorageSync(`inquiry_chat_${this.data.sessionId}`, body.data)
        }
        this._planReady = true
      },
      fail: () => { this._planReady = true },
    })
  },
})
