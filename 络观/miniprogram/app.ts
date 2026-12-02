// app.ts
import { BASE_URL } from './utils/request'
import { readPendingReportSessions, removePendingReportSession } from './utils/pending-report'

type ReportNotice = {
  title: string
  content: string
  goHistory?: boolean
}

let pendingReportTimer: number | null = null

App<IAppOption>({
  globalData: {
    reportNoticeOpen: false,
    reportNoticeQueue: [] as ReportNotice[],
  },

  onLaunch() {
    this.checkLogin()
    this.ensureWxOpenidBound()
  },

  onShow() {
    this.checkLogin()
    this.ensureWxOpenidBound()
    this.startPendingReportNotifier()
  },

  /**
   * 自动补绑 wx_openid：已登录但本地标记 hasWxOpenid=false 时，
   * 静默调用 wx.login + 后端 /api/auth/bind_wxopenid 写入 openid。
   * 失败不打扰用户（订阅推送时再提示）。
   */
  ensureWxOpenidBound() {
    if (!wx.getStorageSync('token')) return
    if (wx.getStorageSync('hasWxOpenid')) return

    wx.login({
      success: (res) => {
        if (!res || !res.code) return
        const token = wx.getStorageSync('token') as string
        wx.request({
          url: `${BASE_URL}/api/auth/bind_wxopenid`,
          method: 'POST',
          data: { js_code: res.code },
          header: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : '',
          },
          success: (r: any) => {
            const body = r && r.data
            if (body && body.code === 0 && body.data && body.data.has_wx_openid) {
              wx.setStorageSync('hasWxOpenid', true)
            }
          },
          fail: () => { /* 静默失败 */ },
        })
      },
      fail: () => { /* 静默失败 */ },
    })
  },

  onHide() {
    this.stopPendingReportNotifier()
  },

  checkLogin() {
    const token = wx.getStorageSync('token')
    if (!token) {
      wx.reLaunch({ url: '/pages/login/login' })
    }
  },

  stopPendingReportNotifier() {
    if (pendingReportTimer !== null) {
      clearTimeout(pendingReportTimer)
      pendingReportTimer = null
    }
  },

  startPendingReportNotifier() {
    this.stopPendingReportNotifier()
    if (!wx.getStorageSync('token')) return
    if (readPendingReportSessions().length === 0) return

    const poll = async () => {
      const pendingSessions = readPendingReportSessions()
      if (pendingSessions.length === 0) {
        this.refreshReportPages()
        return
      }

      let readyCount = 0
      let failedMessage = ''

      for (const session of pendingSessions) {
        try {
          const status = await this.fetchSessionStatus(session.sessionId)
          if (status.report_ready) {
            removePendingReportSession(session.sessionId)
            readyCount += 1
            continue
          }
          if (status.report_status === 'failed') {
            removePendingReportSession(session.sessionId)
            failedMessage = status.last_error || '后台生成报告时出现异常，请稍后在历史页面查看。'
          }
        } catch (_) {
          // 静默等待下一轮轮询，避免前台反复弹出网络错误。
        }
      }

      this.refreshReportPages()
      if (readyCount > 0) {
        this.enqueueReportNotice({
          title: '报告生成完毕',
          content: readyCount === 1
            ? '您的健康监测报告已生成完毕，可以前往历史页面查看。'
            : `您有 ${readyCount} 份健康监测报告已生成完毕，可以前往历史页面查看。`,
          goHistory: true,
        })
      }
      if (failedMessage) {
        this.enqueueReportNotice({
          title: '报告生成异常',
          content: failedMessage,
        })
      }

      if (readPendingReportSessions().length > 0) {
        pendingReportTimer = setTimeout(poll, 5000) as unknown as number
      }
    }

    pendingReportTimer = setTimeout(poll, 2500) as unknown as number
  },

  fetchSessionStatus(sessionId: string): Promise<any> {
    const token = wx.getStorageSync('token') as string
    return new Promise((resolve, reject) => {
      wx.request({
        url: `${BASE_URL}/api/session/status?session_id=${encodeURIComponent(sessionId)}`,
        method: 'GET',
        header: {
          'Content-Type': 'application/json',
          'Authorization': token ? `Bearer ${token}` : '',
        },
        success: (res: any) => {
          const body = res.data || {}
          if (body.code === 0) {
            resolve(body.data || {})
            return
          }
          reject(body)
        },
        fail: reject,
      })
    })
  },

  enqueueReportNotice(notice: ReportNotice) {
    const queue = this.globalData.reportNoticeQueue as ReportNotice[]
    queue.push(notice)
    this.globalData.reportNoticeQueue = queue
    this.drainReportNoticeQueue()
  },

  drainReportNoticeQueue() {
    if (this.globalData.reportNoticeOpen) return
    const queue = this.globalData.reportNoticeQueue as ReportNotice[]
    const nextNotice = queue.shift()
    this.globalData.reportNoticeQueue = queue
    if (!nextNotice) return

    this.globalData.reportNoticeOpen = true
    wx.showModal({
      title: nextNotice.title,
      content: nextNotice.content,
      confirmText: nextNotice.goHistory ? '前往历史页' : '我知道了',
      cancelText: nextNotice.goHistory ? '稍后查看' : '关闭',
      showCancel: !!nextNotice.goHistory,
      success: (res) => {
        if (nextNotice.goHistory && res.confirm) {
          this.openHistoryPage()
        }
      },
      complete: () => {
        this.globalData.reportNoticeOpen = false
        this.drainReportNoticeQueue()
      },
    })
  },

  openHistoryPage() {
    const pages = getCurrentPages() as Array<any>
    const currentPage = pages[pages.length - 1]
    if (currentPage && currentPage.route === 'pages/history/history') {
      // 避免使用可选链 ?. ：部分真机的旧版 JSCore 不支持，会抛 SyntaxError
      if (typeof currentPage.refreshPendingSummary === 'function') currentPage.refreshPendingSummary()
      if (typeof currentPage.loadList === 'function') currentPage.loadList()
      return
    }
    wx.switchTab({ url: '/pages/history/history' })
  },

  refreshReportPages() {
    const pages = getCurrentPages() as Array<any>
    pages.forEach(page => {
      if (typeof page.refreshPendingSummary === 'function') page.refreshPendingSummary()
      if (page.route === 'pages/history/history') {
        if (typeof page.loadList === 'function') page.loadList()
      }
    })
  },
})
