// pages/register/register.ts
import request from '../../utils/request'

Page({
  data: {
    name: '',
    phone: '',
    gender: 0,        // 0=未选, 1=男, 2=女
    birthMonth: '',   // 格式 YYYY-MM
    height: '',
    weight: '',
    loading: false,
    errorMsg: '',
    nameFocus: false,
    phoneFocus: false,
    heightFocus: false,
    weightFocus: false,
    // picker 日期上限
    maxDate: ''
  },

  onLoad() {
    const now = new Date()
    this.setData({
      maxDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    })
    // 从 storage 预填已知信息
    const savedName  = wx.getStorageSync('name')  as string
    const savedPhone = wx.getStorageSync('phone') as string
    if (savedName)  this.setData({ name: savedName })
    if (savedPhone) this.setData({ phone: savedPhone })
  },

  onNameInput(e: any)   { this.setData({ name: e.detail.value, errorMsg: '' }) },
  onPhoneInput(e: any)  { this.setData({ phone: e.detail.value, errorMsg: '' }) },
  onHeightInput(e: any) { this.setData({ height: e.detail.value, errorMsg: '' }) },
  onWeightInput(e: any) { this.setData({ weight: e.detail.value, errorMsg: '' }) },

  onNameFocus()   { this.setData({ nameFocus: true }) },
  onNameBlur()    { this.setData({ nameFocus: false }) },
  onPhoneFocus()  { this.setData({ phoneFocus: true }) },
  onPhoneBlur()   { this.setData({ phoneFocus: false }) },
  onHeightFocus() { this.setData({ heightFocus: true }) },
  onHeightBlur()  { this.setData({ heightFocus: false }) },
  onWeightFocus() { this.setData({ weightFocus: true }) },
  onWeightBlur()  { this.setData({ weightFocus: false }) },

  selectGender(e: any) {
    this.setData({ gender: parseInt(e.currentTarget.dataset.gender, 10) })
  },

  onBirthChange(e: any) {
    this.setData({ birthMonth: e.detail.value })
  },

  validate(): string {
    const { name, phone, gender, height, weight } = this.data
    if (!name.trim())                  return '请输入您的姓名'
    if (name.trim().length < 2)        return '姓名至少需要2个字符'
    if (!phone)                        return '请输入手机号'
    if (!/^1[3-9]\d{9}$/.test(phone)) return '请输入正确格式的手机号'
    if (gender === 0)                  return '请选择性别'
    const h = parseFloat(height)
    const w = parseFloat(weight)
    if (height && (isNaN(h) || h < 50 || h > 250)) return '请输入正确的身高（50-250 cm）'
    if (weight && (isNaN(w) || w < 10 || w > 300)) return '请输入正确的体重（10-300 kg）'
    return ''
  },

  async onSubmit() {
    const err = this.validate()
    if (err) { this.setData({ errorMsg: err }); return }

    this.setData({ loading: true, errorMsg: '' })
    try {
      // 调用后端 register（phone + name）
      const data = await request({
        url: '/api/auth/register',
        method: 'POST',
        data: { phone: this.data.phone.trim(), name: this.data.name.trim() }
      })
      // 后端 token
      wx.setStorageSync('token',      data.token)
      wx.setStorageSync('phone',      data.phone)
      wx.setStorageSync('name',       data.name)
      // 额外信息本地存储
      wx.setStorageSync('gender',     this.data.gender)
      wx.setStorageSync('birthMonth', this.data.birthMonth)
      wx.setStorageSync('height',     this.data.height)
      wx.setStorageSync('weight',     this.data.weight)

      wx.showToast({ title: '注册成功', icon: 'success', duration: 1200 })
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 1200)
    } catch (_) {
      // request 内部已弹窗
    } finally {
      this.setData({ loading: false })
    }
  },

  goLogin() {
    wx.navigateBack()
  }
})
