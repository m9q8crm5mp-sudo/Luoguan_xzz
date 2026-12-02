export interface CachedReportFile {
  key: string
  filePath: string
  sourceUrl: string
  updatedAt: string
}

const STORAGE_KEY = 'cachedReportFiles'
const REPORT_DIR = `${wx.env.USER_DATA_PATH}/reports`

function readCachedReportFiles(): Record<string, CachedReportFile> {
  const raw = wx.getStorageSync(STORAGE_KEY)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw as Record<string, CachedReportFile>
}

function writeCachedReportFiles(map: Record<string, CachedReportFile>) {
  wx.setStorageSync(STORAGE_KEY, map)
}

function sanitizeFileComponent(value: string): string {
  return String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|#%&{}$!'@+=`\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
}

function buildCacheKey(reportId: string, sourceUrl: string): string {
  const cleanReportId = String(reportId || '').trim()
  if (cleanReportId) return `report_${cleanReportId}`
  const cleanUrl = sanitizeFileComponent(sourceUrl || '')
  return `url_${cleanUrl || 'report'}`
}

function buildLocalReportPath(reportId: string, sourceUrl: string, fileNameHint: string): string {
  const cacheKey = sanitizeFileComponent(buildCacheKey(reportId, sourceUrl)) || 'report'
  const baseName = sanitizeFileComponent(String(fileNameHint || '').replace(/\.pdf$/i, '')) || '诊断报告'
  return `${REPORT_DIR}/${baseName}_${cacheKey}.pdf`
}

function ensureReportDirectory() {
  const fileSystemManager = wx.getFileSystemManager() as any
  try {
    if (typeof fileSystemManager.mkdirSync === 'function') {
      fileSystemManager.mkdirSync(REPORT_DIR, true)
      return
    }
  } catch (_) {
    // 目录已存在时继续沿用即可。
  }
}

function fileExists(filePath: string): boolean {
  if (!filePath) return false
  const fileSystemManager = wx.getFileSystemManager() as any
  try {
    if (typeof fileSystemManager.accessSync === 'function') {
      fileSystemManager.accessSync(filePath)
      return true
    }
  } catch (_) {
    return false
  }
  return false
}

function rememberCachedReportFile(reportId: string, sourceUrl: string, filePath: string) {
  const key = buildCacheKey(reportId, sourceUrl)
  const current = readCachedReportFiles()
  current[key] = {
    key,
    filePath,
    sourceUrl,
    updatedAt: new Date().toISOString(),
  }
  writeCachedReportFiles(current)
}

function clearMissingCachedReportFile(reportId: string, sourceUrl: string) {
  const key = buildCacheKey(reportId, sourceUrl)
  const current = readCachedReportFiles()
  if (!current[key]) return
  delete current[key]
  writeCachedReportFiles(current)
}

function copyTempFileToLocal(tempFilePath: string, targetPath: string): Promise<string> {
  ensureReportDirectory()
  const fileSystemManager = wx.getFileSystemManager() as any
  try {
    if (fileExists(targetPath) && typeof fileSystemManager.unlinkSync === 'function') {
      fileSystemManager.unlinkSync(targetPath)
    }
  } catch (_) {
    // 删除旧文件失败时继续尝试覆盖。
  }

  return new Promise((resolve, reject) => {
    fileSystemManager.copyFile({
      srcPath: tempFilePath,
      destPath: targetPath,
      success: () => resolve(targetPath),
      fail: reject,
    })
  })
}

export function getCachedReportFilePath(reportId: string, sourceUrl: string): string {
  const key = buildCacheKey(reportId, sourceUrl)
  const current = readCachedReportFiles()
  const cached = current[key]
  if (!cached || !cached.filePath) return ''
  if (fileExists(cached.filePath)) return cached.filePath
  clearMissingCachedReportFile(reportId, sourceUrl)
  return ''
}

export function downloadReportToLocal(options: {
  reportId: string
  sourceUrl: string
  downloadUrl: string
  fileNameHint: string
}): Promise<{ savedFilePath: string; fromCache: boolean }> {
  const { reportId, sourceUrl, downloadUrl, fileNameHint } = options
  const cachedPath = getCachedReportFilePath(reportId, sourceUrl)
  if (cachedPath) {
    return Promise.resolve({ savedFilePath: cachedPath, fromCache: true })
  }
  if (!downloadUrl) {
    return Promise.reject(new Error('暂无可下载的 PDF 文件'))
  }

  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: downloadUrl,
      success: async (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`download status ${res.statusCode}`))
          return
        }
        try {
          const targetPath = buildLocalReportPath(reportId, sourceUrl || downloadUrl, fileNameHint)
          const savedFilePath = await copyTempFileToLocal(res.tempFilePath, targetPath)
          rememberCachedReportFile(reportId, sourceUrl || downloadUrl, savedFilePath)
          resolve({ savedFilePath, fromCache: false })
        } catch (error) {
          reject(error)
        }
      },
      fail: reject,
    })
  })
}