// utils/avatar.ts —— 用户头像管理（本地）
//
// 设计：
//   - 用户头像通过 <button open-type="chooseAvatar"> 获取（微信默认头像 / 拍照 / 相册）
//   - chooseAvatar 拿到的临时路径必须复制到 USER_DATA_PATH 才能长期使用
//   - 复制后的本地路径存到 storage（key: userAvatarPath）
//   - 任意页面通过 getAvatarPath() 拿到当前头像本地路径
//   - 退出登录调 clearAvatar() 清除

const STORAGE_KEY = 'userAvatarPath'
const AVATAR_DIR = `${wx.env.USER_DATA_PATH}/avatar`
const AVATAR_FILE = `${AVATAR_DIR}/user_avatar.png`

function ensureDir() {
  const fs = wx.getFileSystemManager() as any
  try {
    if (typeof fs.mkdirSync === 'function') {
      fs.mkdirSync(AVATAR_DIR, true)
    }
  } catch (_) {
    // 已存在不算错
  }
}

function fileExists(filePath: string): boolean {
  if (!filePath) return false
  const fs = wx.getFileSystemManager() as any
  try {
    if (typeof fs.accessSync === 'function') {
      fs.accessSync(filePath)
      return true
    }
  } catch (_) {
    return false
  }
  return false
}

/** 内部：把一个**本地路径**（不带 https 协议）复制到永久位置 */
function _persistLocal(localTempPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    ensureDir()
    const fs = wx.getFileSystemManager() as any
    try {
      if (fileExists(AVATAR_FILE) && typeof fs.unlinkSync === 'function') {
        fs.unlinkSync(AVATAR_FILE)
      }
    } catch (_) {}
    fs.copyFile({
      srcPath: localTempPath,
      destPath: AVATAR_FILE,
      success: () => {
        wx.setStorageSync(STORAGE_KEY, AVATAR_FILE)
        resolve(AVATAR_FILE)
      },
      fail: (err: any) => reject(err),
    })
  })
}

/**
 * 把 chooseAvatar 拿到的临时路径持久化到本地永久位置。
 *
 * chooseAvatar 在不同源下返回的 tempPath 形态不同：
 *   - 微信默认头像：`https://thirdwx.qlogo.cn/...` 远程 URL，必须先 downloadFile
 *   - 拍照 / 相册：`http://tmp/...` 或 `wxfile://...` 本地路径，直接 copyFile
 *
 * 返回保存后的本地路径。
 */
export function saveAvatarFromTemp(tempPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!tempPath) {
      reject(new Error('empty tempPath'))
      return
    }
    if (/^https?:\/\//i.test(tempPath)) {
      // 微信默认头像走远程 → 先 downloadFile 拉到本地 tempFilePath，再 copyFile
      wx.downloadFile({
        url: tempPath,
        success: (res) => {
          if (res.statusCode !== 200 || !res.tempFilePath) {
            reject(new Error(`download status ${res.statusCode}`))
            return
          }
          _persistLocal(res.tempFilePath).then(resolve).catch(reject)
        },
        fail: (err) => reject(err),
      })
    } else {
      _persistLocal(tempPath).then(resolve).catch(reject)
    }
  })
}

/**
 * 读 storage 里的头像本地路径；不存在或文件已丢失返回空串。
 */
export function getAvatarPath(): string {
  const path = wx.getStorageSync(STORAGE_KEY) as string
  if (!path) return ''
  if (!fileExists(path)) {
    wx.removeStorageSync(STORAGE_KEY)
    return ''
  }
  return path
}

/**
 * 兼容旧调用名。**不再附加 ?t= 时间戳**：wxfile:// 协议对 query string
 * 支持不一致，曾导致真机上 <image> 无法加载。同页面内强制刷新交给调用方
 * 做"先 setData('')、再 setData(真实路径)"两步即可。
 */
export function getAvatarPathWithBust(): string {
  return getAvatarPath()
}

/** 清除头像（退出登录调用） */
export function clearAvatar() {
  const fs = wx.getFileSystemManager() as any
  try {
    if (fileExists(AVATAR_FILE) && typeof fs.unlinkSync === 'function') {
      fs.unlinkSync(AVATAR_FILE)
    }
  } catch (_) {}
  wx.removeStorageSync(STORAGE_KEY)
}
