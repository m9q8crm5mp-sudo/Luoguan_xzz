// utils/request.ts —— 统一 HTTP 请求封装

/**
 * 后端 base url，按优先级取值：
 *   1. storage 里的 apiBaseUrl（开发者工具 Console 手动覆盖用，仅模拟器生效）
 *   2. DEFAULT_BASE_URL 常量 —— **真机调试 / 演示主要走这里**
 *      （真机 storage 跟开发者工具 storage 是隔离的，所以真机只能用默认值）
 *
 * 正式上线域名（已备案 + HTTPS）。如需临时切到本地/内网调试，
 * 可在开发者工具 Console 执行 wx.setStorageSync('apiBaseUrl', 'http://...') 覆盖。
 */
const DEFAULT_BASE_URL = 'https://api.luoguan.top'

const BASE_URL = (wx.getStorageSync('apiBaseUrl') as string) || DEFAULT_BASE_URL

interface RequestOptions {
  url: string
  data?: Record<string, any>
  header?: Record<string, string>
}

const request = (options: RequestOptions): Promise<any> => {
  return new Promise((resolve, reject) => {
    const token = wx.getStorageSync('token') as string

    wx.request({
      url: BASE_URL + options.url,
      method: options.method || 'GET',
      data: options.data || {},
      header: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
        ...(options.header || {})
      },
      success(res: any) {
        const body = res.data as { code: number; message?: string; data: any }
        if (body.code === 0) {
          resolve(body.data)
        } else {
          wx.showToast({
            title: body.message || '请求失败，请重试',
            icon: 'none',
            duration: 2500
          })
          reject(body)
        }
      },
      fail(err: any) {
        wx.showToast({
          title: '网络连接失败，请检查网络',
          icon: 'none',
          duration: 2500
        })
        reject(err)
      }
    })
  })
}

/** 上传图片文件到后端（multipart/form-data）
 *  对应后端 POST /upload-image/，返回 VisionResult 对象。
 */
const uploadImage = (filePath: string, sessionId?: string): Promise<any> => {
  return new Promise((resolve, reject) => {
    const token = wx.getStorageSync('token') as string
    const formData: Record<string, string> = {}
    if (sessionId) formData['session_id'] = sessionId

    wx.uploadFile({
      url: BASE_URL + '/upload-image/',
      filePath,
      name: 'file',
      formData,
      header: {
        Authorization: token ? `Bearer ${token}` : ''
      },
      success(res: any) {
        try {
          const body = JSON.parse(res.data)
          // 后端直接返回 VisionResult，不套 {code, data} 结构
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(body)
          } else {
            wx.showToast({ title: body.detail || '上传失败，请重试', icon: 'none', duration: 2500 })
            reject(body)
          }
        } catch (_) {
          wx.showToast({ title: '响应解析失败，请重试', icon: 'none', duration: 2500 })
          reject(new Error('parse error'))
        }
      },
      fail(err: any) {
        wx.showToast({ title: '网络连接失败，请检查网络', icon: 'none', duration: 2500 })
        reject(err)
      }
    })
  })
}

/** 把一段完整的 UTF-8 字节解码成字符串（输入必须是完整的 UTF-8，不能从多字节中间截断）。 */
function utf8ToStr(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  const len = bytes.length
  while (i < len) {
    const b0 = bytes[i++]
    if (b0 < 0x80) {
      out += String.fromCharCode(b0)
    } else if (b0 >= 0xC0 && b0 < 0xE0) {
      const b1 = bytes[i++] & 0x3F
      out += String.fromCharCode(((b0 & 0x1F) << 6) | b1)
    } else if (b0 >= 0xE0 && b0 < 0xF0) {
      const b1 = bytes[i++] & 0x3F
      const b2 = bytes[i++] & 0x3F
      out += String.fromCharCode(((b0 & 0x0F) << 12) | (b1 << 6) | b2)
    } else {
      const b1 = bytes[i++] & 0x3F
      const b2 = bytes[i++] & 0x3F
      const b3 = bytes[i++] & 0x3F
      let cp = ((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3
      cp -= 0x10000
      out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF))
    }
  }
  return out
}

interface StreamOptions {
  url: string
  method?: 'POST'
  data?: Record<string, any>
  onDelta: (text: string) => void   // 收到一段文本增量
  onDone?: () => void               // 正常结束
  onError?: (msg: string) => void   // 出错（网络/后端错误事件）
}

/**
 * SSE 流式请求（chunked transfer）。后端按 `data: {...}\n\n` 逐段推送，
 * 本函数边收边解码，回调 onDelta 输出文本增量，实现“一个字一个字”展示。
 * 返回 RequestTask，可调用 .abort() 中断。
 */
const requestStream = (options: StreamOptions): WechatMiniprogram.RequestTask => {
  const token = wx.getStorageSync('token') as string
  let byteBuf = new Uint8Array(0)  // 尚未凑成完整 SSE 事件的原始字节
  let finished = false

  const finish = () => {
    if (finished) return
    finished = true
    options.onDone && options.onDone()
  }

  // 注：enableChunked / onChunkReceived 在部分旧版 typings 里没有声明，故用 any 规避类型报错。
  const task: any = wx.request({
    url: BASE_URL + options.url,
    method: options.method || 'POST',
    data: options.data || {},
    enableChunked: true,
    responseType: 'arraybuffer',
    header: {
      'Content-Type': 'application/json',
      'Authorization': token ? `Bearer ${token}` : ''
    },
    fail() {
      if (!finished) {
        finished = true
        options.onError && options.onError('网络连接失败，请检查网络')
      }
    },
    complete() {
      // 兜底：若后端未发 [DONE]（异常断流），也结束打字状态。
      finish()
    }
  } as any)

  // 解析已累积字节里所有“完整”事件（以 \n\n 分隔），保留末尾不完整片段。
  const drain = () => {
    // 找到最后一个 \n\n 的结束位置，之前的字节都是完整事件（完整 UTF-8）。
    let cut = -1
    for (let i = byteBuf.length - 2; i >= 0; i--) {
      if (byteBuf[i] === 0x0a && byteBuf[i + 1] === 0x0a) { cut = i + 2; break }
    }
    if (cut < 0) return
    const completeStr = utf8ToStr(byteBuf.subarray(0, cut))
    byteBuf = byteBuf.slice(cut)

    const events = completeStr.split('\n\n')
    for (const ev of events) {
      const line = ev.replace(/\r/g, '').trim()
      if (!line || !line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') { finish(); continue }
      try {
        const obj = JSON.parse(payload)
        if (obj.error) {
          if (!finished) { finished = true; options.onError && options.onError(obj.error) }
        } else if (typeof obj.delta === 'string') {
          options.onDelta(obj.delta)
        }
      } catch (_) {}
    }
  }

  task.onChunkReceived((res: any) => {
    const chunk = new Uint8Array(res.data)
    const merged = new Uint8Array(byteBuf.length + chunk.length)
    merged.set(byteBuf)
    merged.set(chunk, byteBuf.length)
    byteBuf = merged
    drain()
  })

  return task
}

export default request
export { BASE_URL, uploadImage, requestStream }

interface UploadOptions {
  url: string
  filePath: string
  name: string
  formData?: Record<string, string>
}

/**
 * 通用文件上传，返回后端 {code, message, data} 包裹结构。
 * 用于 POST /api/tongue/upload 等带会话缓冲的接口。
 */
export const uploadFile = (options: UploadOptions): Promise<any> => {
  return new Promise((resolve, reject) => {
    const token = wx.getStorageSync('token') as string
    wx.uploadFile({
      url: BASE_URL + options.url,
      filePath: options.filePath,
      name: options.name,
      formData: options.formData || {},
      header: { Authorization: token ? `Bearer ${token}` : '' },
      success(res: any) {
        // 返回原始响应字符串，由调用方解析（兼容各种包裹格式）
        resolve(res.data)
      },
      fail(err: any) {
        wx.showToast({ title: '上传失败，请检查网络', icon: 'none', duration: 2500 })
        reject(err)
      }
    })
  })
}
