// pages/meridian/meridian.ts
import request from '../../utils/request'

type MeridianPageStatus = 'guide' | 'submitting' | 'error'

Page({
  data: {
    sessionId: '',
    status: 'guide' as MeridianPageStatus,
    statusText: '',
    errorMsg: '',
  },

  onLoad(options: any) {
    this.setData({ sessionId: options.sessionId || '' })
  },

  async onConfirmComplete() {
    if (this.data.status === 'submitting') return

    const sessionId = this.data.sessionId
    const phone = (wx.getStorageSync('phone') as string) || ''
    const name = (wx.getStorageSync('name') as string) || ''

    if (!sessionId) {
      this.setData({
        status: 'error',
        errorMsg: '检测会话不存在，请返回首页重新开始。',
      })
      return
    }

    if (!phone) {
      this.setData({
        status: 'error',
        errorMsg: '未获取到登录手机号，请重新登录后再试。',
      })
      return
    }

    this.setData({
      status: 'submitting',
      errorMsg: '',
      statusText: '正在通知后台开始同步经脉报告…',
    })
    wx.showLoading({ title: '同步中...' })

    try {
      const data = await request({
        url: '/api/session/meridian/complete',
        method: 'POST',
        data: { session_id: sessionId, phone, name },
      })

      const statusText = data.meridian_ready
        ? '经脉报告已同步成功，正在准备下一步…'
        : '后台已开始同步经脉报告，正在为您准备下一步…'

      this.setData({ status: 'guide', statusText })

      // v2：跳转到 40 秒优雅等待页（mode=meridian），给经脉报告生成 / 千问提取留缓冲。
      setTimeout(() => {
        wx.redirectTo({
          url: `/pages/wait/wait?sessionId=${sessionId}&mode=meridian`,
        })
      }, 500)
    } catch (_) {
      this.setData({
        status: 'error',
        statusText: '',
        errorMsg: '同步失败，请确认已在检测仪完成检测并录入正确手机号。',
      })
    } finally {
      wx.hideLoading()
    }
  },

  onRetry() {
    this.setData({
      status: 'guide',
      statusText: '',
      errorMsg: '',
    })
  },
})
