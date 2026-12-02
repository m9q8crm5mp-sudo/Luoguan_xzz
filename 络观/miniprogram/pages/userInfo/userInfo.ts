// pages/userInfo/userInfo.ts
import { getAvatarPathWithBust, saveAvatarFromTemp, clearAvatar } from '../../utils/avatar'

Page({
  data: {
    pageIn: false,
    name: '',
    phone: '',
    maskedPhone: '',
    genderLabel: '',
    birthMonth: '',
    age: '',
    height: '',
    weight: '',
    bmi: '',
    bmiStatus: '',
    heightFocus: false,
    weightFocus: false,
    saving: false,
    avatarUrl: '',
  },

  onAvatarError() {
    this.setData({ avatarUrl: '' })
  },

  onLoad() {
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' }); return
    }
    this.loadInfo()
  },

  onShow() {
    const tabBar = (this as any).getTabBar && (this as any).getTabBar()
    if (tabBar) tabBar.setData({ selected: 3 })
    this.setData({ pageIn: false })
    setTimeout(() => this.setData({ pageIn: true }), 16)
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' }); return
    }
    this.loadInfo()
  },

  loadInfo() {
    const name: string      = wx.getStorageSync('name')       || ''
    const phone: string     = wx.getStorageSync('phone')      || ''
    const gender: number    = wx.getStorageSync('gender')     || 0
    const birthMonth: string = wx.getStorageSync('birthMonth') || ''
    const height: string    = wx.getStorageSync('height')     || ''
    const weight: string    = wx.getStorageSync('weight')     || ''

    const maskedPhone = phone.length === 11
      ? phone.slice(0, 3) + '****' + phone.slice(7)
      : phone

    const genderLabel = gender === 1 ? '男' : gender === 2 ? '女' : '未填写'

    let age = ''
    if (birthMonth) {
      const [y, m] = birthMonth.split('-').map(Number)
      const now = new Date()
      age = String(now.getFullYear() - y - (now.getMonth() + 1 < m ? 1 : 0))
    }

    this.setData({
      name, phone, maskedPhone, genderLabel, birthMonth, height, weight, age,
      avatarUrl: getAvatarPathWithBust(),
    })
    this.calcBMI(height, weight)
  },

  /** 用户在头像按钮里选择了微信头像 / 相册图片 / 拍照 */
  async onChooseAvatar(e: any) {
    const tempPath = (e && e.detail && e.detail.avatarUrl) || ''
    if (!tempPath) {
      wx.showToast({ title: '未获取到头像', icon: 'none' })
      return
    }
    // 1. 先立刻把 tempPath 显示出来，用户立即看到效果（哪怕是远程 https URL，image 也能直接显示）
    this.setData({ avatarUrl: tempPath })
    try {
      // 2. 后台把它持久化到本地永久位置（远程 URL 会先 downloadFile）
      const savedPath = await saveAvatarFromTemp(tempPath)
      // 3. 切到永久路径，避免 tempPath 失效后头像消失
      //    先清空一次让 <image> 释放旧 src，下一个 tick 再设新路径触发重新加载
      this.setData({ avatarUrl: '' })
      setTimeout(() => this.setData({ avatarUrl: savedPath }), 30)
      wx.showToast({ title: '头像已更新', icon: 'success', duration: 1500 })
    } catch (err) {
      console.error('[avatar] saveAvatarFromTemp failed', err)
      // 持久化失败：tempPath 仍显示，但下次进入页面就丢了 — 至少本次会话能看到
      wx.showToast({ title: '头像保存失败，重启后会丢失', icon: 'none', duration: 2200 })
    }
  },

  calcBMI(height: string, weight: string) {
    const h = parseFloat(height)
    const w = parseFloat(weight)
    if (!h || !w || h < 50 || w < 10) {
      this.setData({ bmi: '', bmiStatus: '' }); return
    }
    const hm = h / 100
    const bmiVal = w / (hm * hm)
    const bmiStr = bmiVal.toFixed(1)
    let status = ''
    if (bmiVal < 18.5)       status = '偏轻'
    else if (bmiVal < 24)    status = '正常'
    else if (bmiVal < 28)    status = '偏重'
    else                     status = '肥胖'
    this.setData({ bmi: bmiStr, bmiStatus: status })
  },

  onHeightInput(e: any) {
    const val = e.detail.value
    this.setData({ height: val })
    this.calcBMI(val, this.data.weight)
  },
  onWeightInput(e: any) {
    const val = e.detail.value
    this.setData({ weight: val })
    this.calcBMI(this.data.height, val)
  },

  onHeightFocus() { this.setData({ heightFocus: true }) },
  onHeightBlur()  { this.setData({ heightFocus: false }) },
  onWeightFocus() { this.setData({ weightFocus: true }) },
  onWeightBlur()  { this.setData({ weightFocus: false }) },

  onSave() {
    const { height, weight } = this.data
    const h = parseFloat(height)
    const w = parseFloat(weight)
    if (height && (isNaN(h) || h < 50 || h > 250)) {
      wx.showToast({ title: '请输入正确的身高', icon: 'none' }); return
    }
    if (weight && (isNaN(w) || w < 10 || w > 300)) {
      wx.showToast({ title: '请输入正确的体重', icon: 'none' }); return
    }
    wx.setStorageSync('height', height)
    wx.setStorageSync('weight', weight)
    wx.showToast({ title: '已保存', icon: 'success', duration: 1500 })
  },

  onEditProfile() {
    wx.navigateTo({ url: '/pages/register/register' })
  },

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: '确认退出当前账号吗？',
      confirmColor: '#E05C5C',
      success: (res) => {
        if (res.confirm) {
          // clearStorageSync 只清 KV，不会删 USER_DATA_PATH 下的文件，单独清头像
          clearAvatar()
          wx.clearStorageSync()
          wx.reLaunch({ url: '/pages/login/login' })
        }
      }
    })
  }
})
