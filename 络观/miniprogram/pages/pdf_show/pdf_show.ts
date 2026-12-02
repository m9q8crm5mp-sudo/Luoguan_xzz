// pages/pdf_show/pdf_show.ts
import request, { BASE_URL } from '../../utils/request'
import { downloadReportToLocal, getCachedReportFilePath } from '../../utils/report-file'

function resolvePdfUrl(url: string): string {
  if (!url) return ''
  return /^https?:\/\//.test(url) ? url : BASE_URL + url
}

function buildDownloadUrl(reportId: string, fallbackUrl: string): string {
  if (reportId) return resolvePdfUrl(`/api/report/download?reportId=${encodeURIComponent(reportId)}`)
  return resolvePdfUrl(fallbackUrl)
}

Page({
  data: {
    reportId: '',
    pdfUrl: '',           // 原始 PDF 下载 URL（兜底用）
    pages: [] as string[],// PNG 页面 URL 数组
    swiperIndex: 0,       // swiper 当前下标（0-based）
    currentPage: 1,       // 显示给用户的页码（1-based）
    loading: true,
    errorMsg: '',
    downloading: false,
    savedFilePath: '',
  },

  onLoad(options: any) {
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    const reportId = String(options.reportId || '')
    const pdfUrlRaw = options.pdfUrl ? decodeURIComponent(options.pdfUrl) : ''
    const pdfUrl = buildDownloadUrl(reportId, pdfUrlRaw)

    this.setData({
      reportId,
      pdfUrl,
      savedFilePath: getCachedReportFilePath(reportId, pdfUrl),
    })

    if (!reportId) {
      this.setData({ loading: false, errorMsg: '报告参数缺失，请从历史页面重新进入' })
      return
    }
    this.loadPages(reportId)
  },

  /** 拉取 PDF 渲染后的 PNG 列表 */
  async loadPages(reportId: string) {
    this.setData({ loading: true, errorMsg: '' })
    try {
      const data: any = await request({ url: `/api/report/pages?reportId=${encodeURIComponent(reportId)}` })
      const rawPages: string[] = Array.isArray(data && data.pages) ? data.pages : []
      // 后端可能返回相对路径或完整 URL，统一补全
      const pages = rawPages.map((u) => resolvePdfUrl(u))
      if (pages.length === 0) {
        this.setData({ loading: false, errorMsg: '报告暂无可展示内容，请稍后重试或重新生成报告' })
        return
      }
      this.setData({
        pages,
        swiperIndex: 0,
        currentPage: 1,
        loading: false,
      })
    } catch (err: any) {
      const msg = (err && err.message) || '报告加载失败，请稍后重试'
      this.setData({ loading: false, errorMsg: msg })
    }
  },

  /** swiper 滑动翻页 → 更新页码指示 */
  onSwiperChange(e: any) {
    const idx = Number(e.detail.current) || 0
    this.setData({ swiperIndex: idx, currentPage: idx + 1 })
  },

  /** 点击当前页 → 全屏预览（支持双指放大、保存、转发） */
  onPreviewImage(e: any) {
    const idx = Number(e.currentTarget.dataset.index) || 0
    const { pages } = this.data
    if (!pages.length) return
    wx.previewImage({
      current: pages[idx] || pages[0],
      urls: pages,
    })
  },

  /** "保存到本地"：把原始 PDF 文件下载到小程序沙盒 */
  async onSavePDF() {
    const { reportId, pdfUrl } = this.data
    const sourceUrl = pdfUrl || buildDownloadUrl(reportId, '')
    if (!sourceUrl) {
      wx.showToast({ title: '暂无可下载的报告', icon: 'none' })
      return
    }

    this.setData({ downloading: true })
    wx.showLoading({ title: '下载中…' })
    try {
      const { savedFilePath } = await downloadReportToLocal({
        reportId,
        sourceUrl,
        downloadUrl: sourceUrl,
        fileNameHint: this.buildFileNameHint(),
      })
      this.setData({ savedFilePath })
      wx.hideLoading()
      wx.showModal({
        title: 'PDF 已保存',
        content: '文件已保存到当前设备的微信本地文件中，可立即打开查看；如需转发或另存到系统文件，请在打开后使用右上角菜单。',
        confirmText: '打开文件',
        cancelText: '关闭',
        success: (m) => {
          if (m.confirm) {
            wx.openDocument({ filePath: savedFilePath, fileType: 'pdf', showMenu: true })
          }
        },
      })
    } catch (_) {
      wx.hideLoading()
      wx.showToast({ title: '下载失败，请重试', icon: 'none' })
    } finally {
      this.setData({ downloading: false })
    }
  },

  /** 兜底入口：用微信内置文档阅读器打开原始 PDF（适合想看原版排版/打印的用户） */
  async onOpenInDocReader() {
    const { reportId, pdfUrl, savedFilePath } = this.data
    const sourceUrl = pdfUrl || buildDownloadUrl(reportId, '')
    if (savedFilePath) {
      wx.openDocument({ filePath: savedFilePath, fileType: 'pdf', showMenu: true })
      return
    }
    if (!sourceUrl) {
      wx.showToast({ title: '暂无可预览的 PDF', icon: 'none' })
      return
    }

    wx.showLoading({ title: '加载中…' })
    try {
      const { savedFilePath: fp } = await downloadReportToLocal({
        reportId,
        sourceUrl,
        downloadUrl: sourceUrl,
        fileNameHint: this.buildFileNameHint(),
      })
      this.setData({ savedFilePath: fp })
      wx.hideLoading()
      wx.openDocument({ filePath: fp, fileType: 'pdf', showMenu: true })
    } catch (_) {
      wx.hideLoading()
      wx.showToast({ title: '加载失败，请重试', icon: 'none' })
    }
  },

  buildFileNameHint(): string {
    const safeId = String(this.data.reportId || '').trim()
    return `综合诊断报告${safeId ? `_${safeId}` : ''}.pdf`
  },

  onGoBack() {
    wx.navigateBack()
  },
})
