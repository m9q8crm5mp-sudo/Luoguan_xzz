// pages/history/history.ts
import request, { BASE_URL } from '../../utils/request'
import { readPendingReportSessions } from '../../utils/pending-report'
import { downloadReportToLocal, getCachedReportFilePath } from '../../utils/report-file'

/** 相对路径（/static/reports/...）加上 BASE_URL，完整 URL 不变 */
function resolveUrl(url: string): string {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  return BASE_URL + url
}

function buildDownloadUrl(reportId: string, fallbackUrl: string): string {
  if (reportId) return resolveUrl(`/api/report/download?reportId=${encodeURIComponent(reportId)}`)
  return resolveUrl(fallbackUrl)
}

function isDesktopPlatform(): boolean {
  const platform = (wx.getSystemInfoSync().platform || '').toLowerCase()
  return platform === 'devtools' || platform === 'windows' || platform === 'mac'
}

interface RecordItem {
  reportId: string
  name: string
  createTime: string
  createTimeStr: string
  pdfUrl: string
  localPdfUrl: string
  downloadUrl: string
  downloading: boolean
  savedFilePath: string
  localReady: boolean
}

Page({
  data: {
    pageIn: false,
    maskedPhone: '',
    list: [] as RecordItem[],
    loading: true,
    pendingCount: 0,
    pendingHint: '',
  },

  onLoad() {
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' }); return
    }
    this.initUser()
    this.loadList()
    this.refreshPendingSummary()
  },

  onShow() {
    const tabBar = (this as any).getTabBar && (this as any).getTabBar()
    if (tabBar) tabBar.setData({ selected: 1 })
    this.setData({ pageIn: false })
    setTimeout(() => this.setData({ pageIn: true }), 16)
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    this.loadList()
    this.refreshPendingSummary()
  },

  onPullDownRefresh() {
    this.loadList().finally(() => wx.stopPullDownRefresh())
  },

  initUser() {
    const phone: string = wx.getStorageSync('phone') || ''
    const masked = phone.length === 11
      ? phone.slice(0, 3) + '****' + phone.slice(7)
      : phone
    this.setData({ maskedPhone: masked })
  },

  async loadList() {
    this.setData({ loading: true })
    try {
      const phone: string = wx.getStorageSync('phone') || ''
      const res: any = await request({ url: `/api/report/list?phone=${phone}` })
      // 兼容 {code, data} 包裹格式和直接数组两种形式
      const raw: any[] = (res && res.code === 0 && Array.isArray(res.data)) ? res.data
        : Array.isArray(res) ? res : []
      const list = raw.map(item => ({
        ...item,
        downloadUrl: item.downloadUrl || buildDownloadUrl(item.reportId, item.localPdfUrl || item.pdfUrl || ''),
        createTimeStr: this.formatTime(item.createTime),
        savedFilePath: getCachedReportFilePath(String(item.reportId || ''), item.downloadUrl || buildDownloadUrl(item.reportId, item.localPdfUrl || item.pdfUrl || '')),
        localReady: !!getCachedReportFilePath(String(item.reportId || ''), item.downloadUrl || buildDownloadUrl(item.reportId, item.localPdfUrl || item.pdfUrl || '')),
        downloading: false
      }))
      this.setData({ list })
    } catch (_) {
      this.setData({ list: [] })
    } finally {
      this.setData({ loading: false })
    }
  },

  refreshPendingSummary() {
    const pendingSessions = readPendingReportSessions()
    const pendingCount = pendingSessions.length
    const pendingHint = pendingCount > 0
      ? `后台正在生成 ${pendingCount} 份报告，生成完成后会自动出现在下方历史记录中。`
      : ''
    this.setData({ pendingCount, pendingHint })
  },

  formatTime(str: string): string {
    const d = new Date(str)
    if (isNaN(d.getTime())) return str
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  },

  openLocalReport(savedFilePath: string) {
    wx.openDocument({
      filePath: savedFilePath,
      fileType: 'pdf',
      showMenu: true,
      fail: () => wx.showToast({ title: '本地文件打开失败，请重新下载', icon: 'none' })
    })
  },

  buildReportFileNameHint(item: Partial<RecordItem>) {
    const safeName = String(item.name || '患者').trim() || '患者'
    const safeTime = String(item.createTimeStr || '').replace(/[^0-9]/g, '').slice(0, 12)
    return `${safeName}_诊断报告${safeTime ? `_${safeTime}` : ''}.pdf`
  },

  async onViewReport(e: any) {
    const { reportId, pdfUrl, localPdfUrl, index } = e.currentTarget.dataset
    const sourceUrl = buildDownloadUrl(reportId, localPdfUrl || pdfUrl || '')

    // 优先用本地缓存，缓存命中直接打开（避免重复下载）
    let savedFilePath = getCachedReportFilePath(String(reportId || ''), sourceUrl)

    if (!savedFilePath) {
      wx.showLoading({ title: '加载中…' })
      try {
        const item = this.data.list[index] || {}
        const result = await downloadReportToLocal({
          reportId: String(reportId || ''),
          sourceUrl,
          downloadUrl: sourceUrl,
          fileNameHint: this.buildReportFileNameHint(item),
        })
        savedFilePath = result.savedFilePath
        wx.hideLoading()
        if (typeof index === 'number') {
          this.setData({
            [`list[${index}].savedFilePath`]: savedFilePath,
            [`list[${index}].localReady`]: true,
          })
        }
      } catch (_) {
        wx.hideLoading()
        wx.showToast({ title: '加载失败，请重试', icon: 'none' })
        return
      }
    }

    // 直接用微信文档阅读器打开（真机体验最自然，不再走小程序内嵌图片展示）
    wx.openDocument({
      filePath: savedFilePath,
      fileType: 'pdf',
      showMenu: true,
      fail: () => wx.showToast({ title: '打开失败，请重新下载', icon: 'none' }),
    })
  },

  onViewRemotePdf(e: any) {
    const { reportId, pdfUrl } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/pdf_show/pdf_show?reportId=${reportId}&pdfUrl=${encodeURIComponent(resolveUrl(pdfUrl || ''))}` })
  },

  buildSavedLocationHint(savedFilePath: string): string {
    if (isDesktopPlatform()) {
      return `文件已保存到当前电脑本地路径：\n${savedFilePath}`
    }
    return '文件已保存到当前设备的微信本地文件中，可立即打开查看；如需继续转发或另存到系统文件，请在打开后使用右上角菜单。'
  },

  showSavedFileNotice(savedFilePath: string) {
    const content = this.buildSavedLocationHint(savedFilePath)
    wx.hideLoading()
    wx.showModal({
      title: 'PDF已保存',
      content,
      confirmText: '打开文件',
      cancelText: isDesktopPlatform() ? '复制路径' : '关闭',
      success: (modalRes) => {
        if (modalRes.confirm) {
          wx.openDocument({ filePath: savedFilePath, fileType: 'pdf', showMenu: true })
        } else if (isDesktopPlatform()) {
          wx.setClipboardData({ data: savedFilePath })
        }
      }
    })
  },

  async onDownload(e: any) {
    const { reportId, pdfUrl, downloadUrl, index } = e.currentTarget.dataset
    const fullUrl = resolveUrl(downloadUrl || buildDownloadUrl(reportId || '', pdfUrl || ''))
    if (!fullUrl) { wx.showToast({ title: '报告地址无效', icon: 'none' }); return }
    const item = this.data.list[index] || {}

    // 标记当前卡片为下载中
    this.setData({ [`list[${index}].downloading`]: true })
    wx.showLoading({ title: '下载中...' })

    downloadReportToLocal({
      reportId: String(reportId || ''),
      sourceUrl: fullUrl,
      downloadUrl: fullUrl,
      fileNameHint: this.buildReportFileNameHint(item),
    }).then(({ savedFilePath }) => {
      this.setData({
        [`list[${index}].savedFilePath`]: savedFilePath,
        [`list[${index}].localReady`]: true,
      })
      this.showSavedFileNotice(savedFilePath)
    }).catch(() => {
      wx.hideLoading()
      wx.showToast({ title: '网络错误，请重试', icon: 'none' })
    }).finally(() => {
      this.setData({ [`list[${index}].downloading`]: false })
    })
  },

  goDetect() {
    wx.switchTab({ url: '/pages/index/index' })
  }
})
