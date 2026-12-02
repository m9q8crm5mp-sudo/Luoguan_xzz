// pages/index/index.ts
import request from '../../utils/request'
import { getAvatarPathWithBust } from '../../utils/avatar'

Page({
  data: {
    pageIn: false,
    name: '',
    nameInitial: '',
    avatarUrl: '',
    currentDate: '',
    starting: false,
  },

  onLoad() {
    this.checkLogin()
    this.loadUserInfo()
    this.setCurrentDate()
  },

  onShow() {
    const tabBar = (this as any).getTabBar && (this as any).getTabBar()
    if (tabBar) tabBar.setData({ selected: 0 })
    this.setData({ pageIn: false })
    setTimeout(() => this.setData({ pageIn: true }), 16)
    this.checkLogin()
    // 用户可能在 userInfo 页换了头像，每次回到首页都刷新一次
    this.setData({ avatarUrl: getAvatarPathWithBust() })
  },

  checkLogin() {
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' })
    }
  },

  loadUserInfo() {
    const name = (wx.getStorageSync('name') as string) || '用户'
    this.setData({
      name,
      nameInitial: name.charAt(0),
      avatarUrl: getAvatarPathWithBust(),
    })
  },

  setCurrentDate() {
    const d = new Date()
    this.setData({
      currentDate: `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    })
  },

  async onStartDetection() {
    if (this.data.starting) return
    this.setData({ starting: true })
    wx.showLoading({ title: '正在初始化...' })
    try {
      // v2：开始检测时就把手机号传给后端，后台立刻锚点 + 启动经脉轮询，
      // 用户检测完返回小程序时报告往往已就绪，给千问提取留出时间。
      const phone = (wx.getStorageSync('phone') as string) || ''
      const name = (wx.getStorageSync('name') as string) || ''
      const data = await request({
        url: '/api/session/start',
        method: 'POST',
        data: { phone, name },
      })
      wx.navigateTo({ url: `/pages/meridian/meridian?sessionId=${data.session_id}` })
    } catch (_) {
      // request 内部已弹窗
    } finally {
      wx.hideLoading()
      this.setData({ starting: false })
    }
  },
})

