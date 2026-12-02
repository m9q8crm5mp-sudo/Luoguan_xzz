// pages/login/login.ts
import request from '../../utils/request'

Page({
  data: {
    name: '',
    phone: '',
    loading: false,
    errorMsg: '',
    nameFocus: false,
    phoneFocus: false
  },

  onLoad() {
    // 已登录直接进首页
    if (wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/index/index' })
    }
  },

  onNameInput(e: any)  { this.setData({ name: e.detail.value, errorMsg: '' }) },
  onPhoneInput(e: any) { this.setData({ phone: e.detail.value, errorMsg: '' }) },
  onNameFocus()  { this.setData({ nameFocus: true }) },
  onNameBlur()   { this.setData({ nameFocus: false }) },
  onPhoneFocus() { this.setData({ phoneFocus: true }) },
  onPhoneBlur()  { this.setData({ phoneFocus: false }) },

  validate(): string {
    const { name, phone } = this.data
    if (!name.trim())                      return '请输入您的姓名'
    if (name.trim().length < 2)            return '姓名至少需要2个字符'
    if (!phone)                            return '请输入手机号'
    if (!/^1[3-9]\d{9}$/.test(phone))     return '请输入正确格式的手机号'
    return ''
  },

  /** wx.login 拿 js_code（用于后端换 openid，订阅消息推送必需）；失败返回空串不阻塞登录。 */
  _getWxLoginCode(): Promise<string> {
    return new Promise((resolve) => {
      wx.login({
        success: (res) => resolve(res.code || ''),
        fail: () => resolve(''),
      })
    })
  },

  async onLogin() {
    const err = this.validate()
    if (err) { this.setData({ errorMsg: err }); return }

    this.setData({ loading: true, errorMsg: '' })
    try {
      // 先拿微信 code（拿不到也不阻塞，只是当次登录不绑定 openid，订阅推送会失败）
      const js_code = await this._getWxLoginCode()
      const data = await request({
        url: '/api/auth/register',
        method: 'POST',
        data: {
          phone: this.data.phone.trim(),
          name: this.data.name.trim(),
          js_code,
        },
      })
      wx.setStorageSync('token', data.token)
      wx.setStorageSync('phone', data.phone)
      wx.setStorageSync('name', data.name)
      // 标记是否已绑定 openid，前端可据此决定要不要弹"消息推送"
      wx.setStorageSync('hasWxOpenid', !!data.has_wx_openid)
      wx.showToast({ title: '登录成功', icon: 'success', duration: 1200 })
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 1200)
    } catch (_) {
      // request 内部统一弹窗
    } finally {
      this.setData({ loading: false })
    }
  },

  goRegister() {
    wx.navigateTo({ url: '/pages/register/register' })
  }
})
