// pages/inquiry/inquiry.ts
import { BASE_URL } from '../../utils/request'

// v5：单例的 InnerAudioContext，避免每问一道题就 new 一个吃内存。
let ttsAudio: WechatMiniprogram.InnerAudioContext | null = null
// v5：单例 RecorderManager（小程序里它本来就是单例）
let recorderManager: WechatMiniprogram.RecorderManager | null = null
import { removePendingReportSession, upsertPendingReportSession } from '../../utils/pending-report'

type PageStatus = 'chatting' | 'submitting' | 'waiting' | 'success' | 'failed'

interface ChatMsg {
  id: number
  role: 'ai' | 'user'
  content: string
}

/**
 * 9 个问题各对应一种中医体质（与 backend constitution_inquiry.VALID_CONSTITUTIONS 对齐）。
 * 设计目的：用户做完三步检测后，经脉报告通常还在远程同步（30-90 秒），
 * 用这段时间让用户先回答 9 道体质鉴别题；等经脉报告到了再综合判定，
 * 最终体质判定仍以经脉报告为准，问诊只作为补充验证。
 *
 * 用户回答中带"是 / 有 / 对 / 经常 / 偶尔"等关键词视为该体质命中。
 */
interface ConstitutionQuestion {
  constitution: string  // 体质名（不含"质"字）
  text: string
}

const QUESTIONS: ConstitutionQuestion[] = [
  { constitution: '平和', text: '您好！我是中医AI助手，接下来问您 9 个小问题。\n第 1 题：您平时精力充沛、面色红润、睡眠饮食是否都比较规律？' },
  { constitution: '气虚', text: '第 2 题：您是否经常感到乏力气短、稍微活动就出汗、心慌或者声音偏小？' },
  { constitution: '阳虚', text: '第 3 题：您是否怕冷、手脚常常冰凉、即使天暖也难以暖热？' },
  { constitution: '阴虚', text: '第 4 题：您是否手心脚心容易发热、口干咽燥、夜间容易出汗（盗汗）？' },
  { constitution: '痰湿', text: '第 5 题：您是否觉得身体沉重困倦、口中常有黏腻感、容易困乏想睡？' },
  { constitution: '湿热', text: '第 6 题：您是否面部容易出油、口苦口臭、大便黏滞冲不干净？' },
  { constitution: '血瘀', text: '第 7 题：您是否皮肤容易出现瘀斑、面色偏暗，或者身上某处经常隐隐刺痛？' },
  { constitution: '气郁', text: '第 8 题：您是否容易胸闷、忍不住叹气、情绪低落或者紧张焦虑？' },
  { constitution: '特禀', text: '最后 1 题：您是否容易过敏（皮肤、花粉、食物），或有哮喘、过敏性鼻炎？' },
]

/** v6：三档选项（没有或很少 / 有时 / 经常或总是），level 用于后端打分 */
const ANSWER_OPTIONS: { level: number; key: string; label: string }[] = [
  { level: 1, key: '1', label: '没有或很少' },
  { level: 2, key: '2', label: '有时' },
  { level: 3, key: '3', label: '经常或总是' },
]

/** 五级量表标签（与 wxml 里 data-level 一一对应） */
const LEVEL_LABELS: Record<number, string> = {
  1: '完全没有',
  2: '很少',
  3: '有时',
  4: '经常',
  5: '总是',
}

/** 判断五级量表评分是否命中该体质（>= 3 算命中） */
function _isAffirmative(answer: string): boolean {
  const n = Number(answer)
  if (!Number.isNaN(n)) return n >= 3
  // 兼容旧版数据（自由文本时代）：含"是/有/经常..."视为命中
  const a = (answer || '').trim().toLowerCase()
  if (!a) return false
  if (/^(没有|没|不是|不|否|无|从不|n|no)$/.test(a)) return false
  return /(是|有|对|经常|偶尔|有时|确实|的确|嗯|y|yes|偏|容易|总是|常常)/.test(a)
}

let sessionStatusTimer: number | null = null
let waitingDotsTimer: number | null = null
let progressEstimatorTimer: number | null = null
let voiceSeq = 0

// 单阶段预计耗时（秒），用来在 report 阶段做"时间→进度"的线性估算
const ESTIMATED_REPORT_SECONDS = 30

Page({
  data: {
    picked: 0,          // 选项按下后的短暂高亮（0 = 无）
    sessionId: '',
    status: 'chatting' as PageStatus,
    messages: [] as ChatMsg[],
    inputValue: '',
    currentQ: 0,
    scrollToId: '',
    answers: [] as string[],
    answerOptions: ANSWER_OPTIONS,   // v6：三档选项
    // v3：LLM 对话式问诊。runtimeQuestions / planSource 字段保留是为了兼容旧 _callFinalizeAPI 引用，
    // 实际不再使用题库，AI 自由出题。
    runtimeQuestions: [] as { id: string; text: string }[],
    planSource: 'llm-chat' as 'llm' | 'rule' | 'fallback' | 'llm-chat',
    failMsg: '',
    waitingDots: '',
    waitingHint: '',
    meridianReady: false,
    tongueReady: false,
    inquiryReady: false,
    reportReady: false,
    progressPct: 0,
    elapsedSec: 0,
    awaitingAnswer: false,
    aiThinking: false,        // AI 正在请求下一题
    canSend: false,           // 输入框是否非空
    chatDone: false,          // AI 是否已 [DONE]
    chatCount: 0,             // 已问出的题目数
    maxQuestions: 10,
    voiceOn: false,           // v4：右上角语音播报开关；新 AI 消息到达时自动设为 true
    recording: false,         // v5：按住麦克风录音中
    transcribing: false,      // v5：录音结束、后端识别中
  },

  onLoad(options: any) {
    const sessionId = options.sessionId || ''
    this.setData({ sessionId })

    // 尝试从 wait 页预取的 chat 缓存里读首题；缺失则现场调 start。
    const cached: any = wx.getStorageSync(`inquiry_chat_${sessionId}`) || null
    if (cached && cached.ai_message) {
      this._postAiMessage(cached.ai_message, cached.count || 1)
      // 用完即清，避免回到本页时重复使用
      wx.removeStorageSync(`inquiry_chat_${sessionId}`)
    } else {
      this._startChat()
    }
  },

  onHide() {
    this.clearTimers()
  },

  onShow() {
  },

  onUnload() {
    this.clearTimers()
    // v5：销毁 TTS 上下文，避免离页后还占内存
    if (ttsAudio) {
      try { ttsAudio.stop() } catch (_) {}
      try { ttsAudio.destroy() } catch (_) {}
      ttsAudio = null
    }
    // 录音如果还没停，强制停止
    if (recorderManager && this.data.recording) {
      try { recorderManager.stop() } catch (_) {}
    }
  },

  clearTimers() {
    if (sessionStatusTimer !== null) {
      clearTimeout(sessionStatusTimer)
      sessionStatusTimer = null
    }
    if (waitingDotsTimer !== null) {
      clearInterval(waitingDotsTimer)
      waitingDotsTimer = null
    }
    if (progressEstimatorTimer !== null) {
      clearInterval(progressEstimatorTimer)
      progressEstimatorTimer = null
    }
    this.stopQuestionVoice()
  },

  // v3：通用"贴一条 AI 消息"
  _postAiMessage(content: string, count: number) {
    const msg: ChatMsg = { id: Date.now(), role: 'ai', content }
    this.setData({
      messages: [...this.data.messages, msg],
      awaitingAnswer: true,
      aiThinking: false,
      chatCount: count,
      scrollToId: 'msg-' + msg.id,
    })
    this.speakQuestion(content)
  },

  // 兼容旧调用：postQuestion 在 v3 不再驱动题库，仅作为 noop。
  postQuestion(_idx: number) {},

  async _startChat() {
    this.setData({ aiThinking: true, awaitingAnswer: false })
    try {
      const res: any = await this._requestJson('/api/inquiry/chat/start', 'POST', {
        session_id: this.data.sessionId,
      })
      if (res && res.code === 0 && res.data) {
        this._postAiMessage(res.data.ai_message || '您好，先简单聊聊您最近的身体感受吧。', res.data.count || 1)
        if (res.data.max_questions) this.setData({ maxQuestions: Number(res.data.max_questions) })
      } else {
        this.setData({ aiThinking: false, status: 'failed', failMsg: (res && res.message) || '问诊初始化失败' })
      }
    } catch (e: any) {
      this.setData({ aiThinking: false, status: 'failed', failMsg: (e && e.message) || '网络错误' })
    }
  },

  /** v5：停止 TTS 播放（彻底 destroy，释放音频通道，否则紧接着录音会
   *  被 WeChat 拒为 `operateRecorder:fail:audio is in use`） */
  stopQuestionVoice() {
    voiceSeq += 1
    if (ttsAudio) {
      try { ttsAudio.stop() } catch (_) {}
      try { ttsAudio.destroy() } catch (_) {}
      ttsAudio = null
    }
    if (this.data.voiceOn) this.setData({ voiceOn: false })
  },

  /** v5：用后端 /api/tts/speak 合成的 MP3 流播放
   *  通过 InnerAudioContext 拉远程 mp3。此前用的 wx.readText 是个不存在的
   *  伪 API（typeof 返回 undefined 直接 return），是真正的"从未播过"。 */
  speakQuestion(text: string) {
    const content = (text || '').replace(/\s+/g, ' ').trim()
    if (!content) return
    const seq = voiceSeq + 1
    voiceSeq = seq

    // 先停掉上一段
    if (ttsAudio) {
      try { ttsAudio.stop() } catch (_) {}
      try { ttsAudio.destroy() } catch (_) {}
      ttsAudio = null
    }

    const url = BASE_URL + '/api/tts/speak?text=' + encodeURIComponent(content)
    const ctx = wx.createInnerAudioContext()
    ttsAudio = ctx
    // 锁屏继续播放对问诊页没必要，关掉
    try { (ctx as any).obeyMuteSwitch = false } catch (_) {}
    ctx.src = url
    ctx.autoplay = true

    this.setData({ voiceOn: true })

    ctx.onPlay(() => {
      if (seq !== voiceSeq) return
      // 真正开始播放才把 voiceOn=true（已经是了，这里幂等）
      if (!this.data.voiceOn) this.setData({ voiceOn: true })
    })
    ctx.onEnded(() => {
      if (seq !== voiceSeq) return
      if (this.data.voiceOn) this.setData({ voiceOn: false })
    })
    ctx.onError((err: any) => {
      console.warn('TTS InnerAudio error', err)
      if (seq === voiceSeq && this.data.voiceOn) this.setData({ voiceOn: false })
    })
    ctx.onStop(() => {
      if (seq === voiceSeq && this.data.voiceOn) this.setData({ voiceOn: false })
    })
  },

  /** 右上角喇叭按钮：播放中→停止；停止中→朗读最近一条 AI 问题 */
  onToggleVoice() {
    if (this.data.voiceOn) {
      this.stopQuestionVoice()
      return
    }
    // 找最近一条 AI 消息再读一遍
    const messages = this.data.messages
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'ai') {
        this.speakQuestion(messages[i].content)
        return
      }
    }
    // 没有可朗读内容时给个轻提示，不动状态
    wx.showToast({ title: '暂无可朗读的问题', icon: 'none', duration: 1200 })
  },

  // v2 兼容（wxml 已不再调，但保留 noop 防热重载缓存遗留）
  onSelectLevel(_e: any) {},

  onInputChange(e: any) {
    const v = e.detail.value || ''
    this.setData({ inputValue: v, canSend: !!v.trim() && !this.data.aiThinking })
  },

  onKeyboardShow() {},
  onKeyboardHide() {},

  // v6：点选三档选项作答
  onSelectOption(e: any) {
    if (this.data.status !== 'chatting' || this.data.aiThinking) return
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {}
    const label = String(ds.label || '')
    const level = Number(ds.level) || 0
    if (!label || this.data.picked) return
    // 先让选项“亮”一下，再提交，给按下明确的确认感
    this.setData({ picked: level })
    setTimeout(() => {
      this.setData({ picked: 0 })
      this._submitAnswer(label, level)
    }, 170)
  },

  // v3 兼容：自由文本作答（v6 起界面改用三档选项，此方法保留兜底）
  async onSend() {
    if (this.data.status !== 'chatting') return
    if (!this.data.canSend || this.data.aiThinking) return
    const answer = (this.data.inputValue || '').trim()
    if (!answer) return
    await this._submitAnswer(answer, 0)
  },

  /** v6：语音识别结果确认发送 */
  onSendRecognized() {
    const text = (this.data.inputValue || '').trim()
    if (!text) return
    this.setData({ inputValue: '', canSend: false })
    this._submitAnswer(text, 0)
  },

  /** v6：丢弃识别结果，重说一次 */
  onClearRecognized() {
    this.setData({ inputValue: '', canSend: false })
  },

  /** 统一提交作答 → /api/inquiry/chat/next，拿下一题或结束对话 */
  async _submitAnswer(answer: string, level: number) {
    if (this.data.status !== 'chatting' || this.data.aiThinking) return
    this.stopQuestionVoice()

    const userMsg: ChatMsg = { id: Date.now(), role: 'user', content: answer }
    this.setData({
      messages: [...this.data.messages, userMsg],
      answers: [...this.data.answers, answer],
      inputValue: '',
      canSend: false,
      awaitingAnswer: false,
      aiThinking: true,
      scrollToId: 'msg-' + userMsg.id,
    })

    const payload: Record<string, any> = {
      session_id: this.data.sessionId,
      answer,
    }
    // 选项自带等级时一并上报，后端可据此打分（后端不支持时会被忽略）
    if (level > 0) payload.answer_level = level

    try {
      const res: any = await this._requestJson('/api/inquiry/chat/next', 'POST', payload)
      if (!res || res.code !== 0 || !res.data) {
        this.setData({ aiThinking: false, awaitingAnswer: true })
        wx.showToast({ title: (res && res.message) || 'AI 回复失败，请重试', icon: 'none' })
        return
      }
      const data = res.data
      const aiText = String(data.ai_message || '')
      if (aiText) this._postAiMessage(aiText, Number(data.count) || this.data.chatCount + 1)
      else this.setData({ aiThinking: false })
      if (data.done) {
        this.setData({ chatDone: true, awaitingAnswer: false })
        setTimeout(() => this.onFinalize(), 800)
      }
    } catch (e: any) {
      this.setData({ aiThinking: false, awaitingAnswer: true })
      wx.showToast({ title: '网络错误，请重试', icon: 'none' })
    }
  },

  /** v5：按住麦克风 → 开始录音（WAV / 16k mono，正好喂后端 Vosk）。 */
  onMicTouchStart() {
    if (this.data.aiThinking || this.data.transcribing) return
    // 关键：先把 TTS 彻底 destroy（不仅 stop），否则 WeChat 会用
    // `operateRecorder:fail:audio is in use` 拒绝录音。
    this.stopQuestionVoice()
    this._ensureRecorder()
    this._micCancelled = false

    const opts: any = {
      duration: 60000,            // 最大 60s
      sampleRate: 16000,          // Vosk 要 16k
      numberOfChannels: 1,        // Vosk 要单声道
      encodeBitRate: 48000,
      format: 'wav',              // Vosk 要 WAV PCM
      frameSize: 50,
    }

    // TTS destroy 是异步的，给系统 ~120ms 释放音频通道再 start。
    setTimeout(() => {
      try {
        recorderManager!.start(opts)
      } catch (e: any) {
        console.warn('recorder start failed', e)
        wx.showToast({ title: '无法启动录音', icon: 'none' })
      }
    }, 120)
  },

  /** 懒注册 recorder 事件（只注册一次）。 */
  _ensureRecorder() {
    if (recorderManager) return
    recorderManager = wx.getRecorderManager()
    recorderManager.onStart(() => {
      this.setData({ recording: true })
    })
    recorderManager.onError((err: any) => {
      const msg = (err && err.errMsg) || ''
      console.warn('recorder error', err)
      // 注意：onError 触发不一定意味着录音失败——实测 WeChat 偶尔在 start
      // 瞬间报 "audio is in use" 但 onStop 后仍能拿到完整音频。所以这里只在
      // 真正致命的错误（无权限）时打扰用户；其它 audio is xxx 一概静默吞，
      // 让 onStop 自己决定能不能上传识别。
      if (/auth\s*deny|scope\.record/i.test(msg)) {
        this.setData({ recording: false, transcribing: false })
        wx.showModal({
          title: '需要麦克风权限',
          content: '请在「设置 → 允许使用麦克风」中开启，然后再次按住说话。',
          showCancel: true,
          confirmText: '去设置',
          success: (r) => { if (r.confirm) wx.openSetting({}) },
        })
        return
      }
      if (/audio\s*is/i.test(msg)) {
        // 静默：onStop 通常会照常带音频回来，让 _uploadRecording 接管。
        return
      }
      // 其余真未知错误：保留提示，但不阻断后续 onStop 流程。
      this.setData({ recording: false, transcribing: false })
      wx.showToast({ title: '录音失败：' + msg, icon: 'none', duration: 2000 })
    })
    recorderManager.onStop((res: any) => {
      this.setData({ recording: false })
      if (this._micCancelled) {
        this._micCancelled = false
        return
      }
      this._uploadRecording(res && res.tempFilePath || '', Number(res && res.duration) || 0)
    })
  },

  /** 松开手指 → 停止录音 → 上传识别 */
  onMicTouchEnd() {
    if (!recorderManager || !this.data.recording) return
    try { recorderManager.stop() } catch (_) {}
  },

  /** touchcancel（手指被打断如来电）→ 视为取消，不上传 */
  onMicTouchCancel() {
    if (!recorderManager || !this.data.recording) return
    this._micCancelled = true
    try { recorderManager.stop() } catch (_) {}
  },

  /** 标记位：onStop 触发时判断是否要丢弃。 */
  _micCancelled: false as boolean,

  /** 上传录音到 /api/stt/transcribe，把识别结果塞进输入框 */
  _uploadRecording(tempFilePath: string, durationMs: number) {
    if (!tempFilePath) return
    // 太短的录音通常是误触，直接丢
    if (durationMs && durationMs < 600) {
      wx.showToast({ title: '说话时间太短', icon: 'none' })
      return
    }
    this.setData({ transcribing: true })
    const token = wx.getStorageSync('token') as string
    wx.uploadFile({
      url: BASE_URL + '/api/stt/transcribe',
      filePath: tempFilePath,
      name: 'file',
      header: { Authorization: token ? `Bearer ${token}` : '' },
      success: (res: any) => {
        let body: any = null
        try { body = JSON.parse(res.data) } catch (_) {}
        if (body && body.code === 0 && body.data) {
          const text = String(body.data.text || '').trim()
          if (!text) {
            wx.showToast({ title: '没听清，请再说一遍', icon: 'none' })
          } else {
            const merged = text   // v6：识别结果直接覆盖，避免多次录音拼接
            this.setData({
              inputValue: merged,
              canSend: !!merged.trim() && !this.data.aiThinking,
            })
          }
        } else {
          wx.showToast({ title: (body && body.message) || '识别失败', icon: 'none' })
        }
      },
      fail: () => {
        wx.showToast({ title: '上传失败，请检查网络', icon: 'none' })
      },
      complete: () => {
        this.setData({ transcribing: false })
      },
    })
  },

  async onFinalize() {
    if (this.data.status !== 'chatting') return
    this.clearTimers()
    this.setData({
      status: 'submitting',
      failMsg: '',
      waitingDots: '',
      waitingHint: '正在结束本次健康监测，请稍候…',
    })

    try {
      const res: any = await this._callFinalizeAPI()
      if (res && res.code === 0) {
        const payload = res.data || {}
        this.enterWaitingMode(payload)
        return
      }
      this.setData({ status: 'failed', failMsg: (res && res.message) || '提交失败，请稍后重试。' })
    } catch (e: any) {
      this.setData({ status: 'failed', failMsg: (e && e.message) || '网络错误，请重试或联系管理员。' })
    }
  },

  applySessionStatus(statusData: any) {
    this.setData({
      meridianReady: !!statusData.meridian_ready,
      tongueReady: !!statusData.tongue_ready,
      inquiryReady: !!statusData.inquiry_ready,
      reportReady: !!statusData.report_ready,
    })
  },

  describeWaitingStatus(statusData: any): string {
    if (statusData.report_ready) {
      return '综合诊断报告已生成。'
    }
    if (!statusData.meridian_ready) {
      return statusData.last_error || '经脉报告正在从检测仪平台同步，预计约 1 分钟，请稍候。'
    }
    if (statusData.report_status === 'generating') {
      return '三方数据已齐，后台正在生成综合诊断报告。'
    }
    return statusData.last_error || '后台正在整合经脉、舌诊与问诊数据。'
  },

  startWaitingDots() {
    if (waitingDotsTimer !== null) {
      clearInterval(waitingDotsTimer)
      waitingDotsTimer = null
    }
    let dots = 0
    waitingDotsTimer = setInterval(() => {
      if (this.data.status !== 'waiting') return
      dots = (dots + 1) % 4
      this.setData({ waitingDots: '.'.repeat(dots) })
    }, 500) as unknown as number
  },

  scheduleStatusPoll() {
    if (sessionStatusTimer !== null) {
      clearTimeout(sessionStatusTimer)
      sessionStatusTimer = null
    }

    const poll = async () => {
      if (this.data.status !== 'waiting') return
      try {
        const res: any = await this._fetchSessionStatus()
        if (res && res.code === 0) {
          const payload = res.data || {}
          this.applySessionStatus(payload)
          this.setData({ progressPct: this.computeProgress(payload, this.data.elapsedSec) })
          if (payload.report_ready) {
            this.clearTimers()
            removePendingReportSession(this.data.sessionId)
            const app = getApp<any>()
            // 兼容旧版 JSCore：避免可选链
            if (app && typeof app.refreshReportPages === 'function') app.refreshReportPages()
            this.setData({
              status: 'success',
              waitingDots: '',
              progressPct: 100,
              waitingHint: '诊断已完成，可前往历史记录查看完整报告。',
            })
            return
          }
          if (payload.report_status === 'failed') {
            this.clearTimers()
            this.setData({
              status: 'failed',
              failMsg: payload.last_error || '综合报告生成失败，请稍后重试。',
            })
            return
          }
          this.setData({ waitingHint: this.describeWaitingStatus(payload) })
        } else {
          this.setData({ waitingHint: '网络波动，正在继续查询报告状态…' })
        }
      } catch (_) {
        this.setData({ waitingHint: '网络波动，正在继续查询报告状态…' })
      }

      if (this.data.status === 'waiting') {
        sessionStatusTimer = setTimeout(poll, 4000) as unknown as number
      }
    }

    sessionStatusTimer = setTimeout(poll, 3500) as unknown as number
  },

  _requestJson(url: string, method: 'GET' | 'POST', data?: Record<string, any>): Promise<any> {
    const token = wx.getStorageSync('token') as string
    return new Promise(resolve => {
      wx.request({
        url: BASE_URL + url,
        method,
        data: data || {},
        header: {
          'Content-Type': 'application/json',
          'Authorization': token ? `Bearer ${token}` : '',
        },
        success: (res: any) => resolve(res.data),
        fail: () => resolve({ code: 1, message: '网络连接失败，请稍后重试' }),
      })
    })
  },

  _buildInquirySummary(): string {
    // v3：对话日志即摘要。把全部消息按"问：…\n答：…"展开成纯文本，
    // 供后端老 finalize 接口的 inquiry_summary 字段使用。
    const { messages } = this.data
    const lines: string[] = []
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]
      lines.push(`${m.role === 'ai' ? '问' : '答'}：${m.content}`)
    }
    return [
      '【对话式问诊（v3，体质判定改由经络报告原页给出）】',
      '问诊形式：LLM 驱动的自由对话',
      '',
      '【完整对话】',
      lines.join('\n'),
    ].join('\n')
  },

  async _callFinalizeAPI(): Promise<any> {
    const { sessionId } = this.data
    const phone = wx.getStorageSync('phone') as string
    const name = wx.getStorageSync('name') as string
    const inquirySummary = this._buildInquirySummary()

    // v3：先调 chat/finalize 让 LLM 整理结构化摘要（四类信息 + 生活建议），
    // 写入 inquiry_result；再调 session/finalize 触发综合报告生成。
    try {
      await this._requestJson('/api/inquiry/chat/finalize', 'POST', { session_id: sessionId })
    } catch (_) {
      // finalize 失败不阻塞主流程，session/finalize 仍会按 inquiry_summary 兜底
    }

    return this._requestJson('/api/session/finalize', 'POST', {
      session_id: sessionId,
      phone,
      name,
      constitution: '',                  // v3：体质不由问诊判定，留空让 synthesize 取经络候选
      inquiry_summary: inquirySummary,
    })
  },

  _fetchSessionStatus(): Promise<any> {
    return this._requestJson('/api/session/status', 'GET', {
      session_id: this.data.sessionId,
    })
  },

  /**
   * 进入等待中：留在原页显示进度条，同时把 session 写入 pending 列表，
   * 即使用户离开 inquiry 页，app.ts 的全局轮询也会接管，生成完弹通知。
   */
  enterWaitingMode(statusData: any) {
    const sessionId = this.data.sessionId
    const phone = wx.getStorageSync('phone') as string
    const name = wx.getStorageSync('name') as string
    const app = getApp<any>()

    this.applySessionStatus(statusData)
    wx.hideLoading()

    // 极少数情况：finalize 时三方数据齐全且报告秒级生成完毕
    if (statusData.report_ready) {
      removePendingReportSession(sessionId)
      this.setData({
        status: 'success',
        waitingDots: '',
        progressPct: 100,
        waitingHint: '诊断已完成，可前往历史记录查看完整报告。',
      })
      return
    }

    // 记录 pending —— 这样即便用户离开本页，app.ts 全局轮询也会监控报告状态
    upsertPendingReportSession({
      sessionId,
      phone,
      name,
      createdAt: new Date().toISOString(),
    })

    this.setData({
      status: 'waiting',
      waitingDots: '',
      waitingHint: this.describeWaitingStatus(statusData),
      elapsedSec: 0,
      progressPct: this.computeProgress(statusData, 0),
    })
    this.startWaitingDots()
    this.startProgressEstimator()
    this.scheduleStatusPoll()
    // 全局轮询也启动一份，防止用户切到后台时本页 timer 被冻结
    if (app && typeof app.startPendingReportNotifier === 'function') app.startPendingReportNotifier()
  },

  /**
   * 估算进度百分比：经脉/舌诊/问诊 ready 各占 25%，report 阶段按时间线性涨到 95%；
   * report_ready 跳 100%。
   */
  computeProgress(s: any, elapsedSec: number): number {
    if (s.report_ready) return 100
    const base =
      (s.meridian_ready ? 25 : 0) +
      (s.tongue_ready ? 25 : 0) +
      (s.inquiry_ready ? 25 : 0)
    const timeProgress = Math.min(25, (elapsedSec / ESTIMATED_REPORT_SECONDS) * 25)
    return Math.min(95, Math.round(base + timeProgress))
  },

  /** 每秒 +1 estimated 秒，刷新进度条 */
  startProgressEstimator() {
    if (progressEstimatorTimer !== null) {
      clearInterval(progressEstimatorTimer)
      progressEstimatorTimer = null
    }
    progressEstimatorTimer = setInterval(() => {
      if (this.data.status !== 'waiting') return
      const next = this.data.elapsedSec + 1
      const pct = this.computeProgress(
        {
          meridian_ready: this.data.meridianReady,
          tongue_ready: this.data.tongueReady,
          inquiry_ready: this.data.inquiryReady,
          report_ready: this.data.reportReady,
        },
        next,
      )
      this.setData({ elapsedSec: next, progressPct: pct })
    }, 1000) as unknown as number
  },

  /** 「完成后微信通知我」—— 真实接入 wx.requestSubscribeMessage + 后端登记订阅任务 */
  async onSubscribeNotify() {
    const NOTIFY_TEMPLATE_ID = 'nhVOprZZx0Uw_al1sqhfxBoF2kRLkQYziBLMKWtUjLk'

    // 未绑定 openid 时当场触发一次补绑，绑成功后继续；不必让用户退出重登。
    if (!wx.getStorageSync('hasWxOpenid')) {
      wx.showLoading({ title: '微信授权中…' })
      const bound = await this._bindOpenidNow()
      wx.hideLoading()
      if (!bound) {
        wx.showModal({
          title: '微信授权暂未完成',
          content: '稍后再试一次即可，您可以先留在本页等待报告生成。',
          showCancel: false,
        })
        return
      }
    }

    this._doSubscribe(NOTIFY_TEMPLATE_ID)
  },

  /** 静默补绑 wx_openid（当场触发一次 wx.login + /api/auth/bind_wxopenid） */
  _bindOpenidNow(): Promise<boolean> {
    return new Promise((resolve) => {
      wx.login({
        success: (res) => {
          if (!res || !res.code) return resolve(false)
          const token = wx.getStorageSync('token') as string
          wx.request({
            url: BASE_URL + '/api/auth/bind_wxopenid',
            method: 'POST',
            data: { js_code: res.code },
            header: {
              'Content-Type': 'application/json',
              'Authorization': token ? `Bearer ${token}` : '',
            },
            success: (r: any) => {
              const body = r && r.data
              const ok = !!(body && body.code === 0 && body.data && body.data.has_wx_openid)
              if (ok) wx.setStorageSync('hasWxOpenid', true)
              resolve(ok)
            },
            fail: () => resolve(false),
          })
        },
        fail: () => resolve(false),
      })
    })
  },

  /** 弹微信原生订阅授权框 + 处理三种结果 */
  _doSubscribe(templateId: string) {
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: (res: any) => {
        const status = res[templateId]
        if (status === 'accept') {
          this._registerSubscribeTask(templateId)
        } else if (status === 'reject') {
          wx.showToast({ title: '已取消通知订阅', icon: 'none' })
        } else if (status === 'ban') {
          wx.showModal({
            title: '通知权限被关闭',
            content: '您已关闭本小程序的服务通知权限。如需开启，请前往微信「设置 → 通知 → 服务通知」中重新打开。',
            showCancel: false,
          })
        } else {
          wx.showToast({ title: `订阅状态：${status}`, icon: 'none' })
        }
      },
      fail: (err: any) => {
        const msg = (err && err.errMsg) || '订阅失败，请稍后重试'
        wx.showModal({
          title: '订阅未成功',
          content: msg + '\n\n您仍可留在本页等待，或稍后到历史页查看报告。',
          showCancel: false,
        })
      },
    })
  },

  /** 把订阅任务登记到后端，由报告生成 worker 末尾消费推送 */
  async _registerSubscribeTask(templateId: string) {
    const token = wx.getStorageSync('token') as string
    try {
      const res: any = await new Promise((resolve) => {
        wx.request({
          url: BASE_URL + '/api/notify/subscribe',
          method: 'POST',
          data: { session_id: this.data.sessionId, template_id: templateId },
          header: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : '',
          },
          success: (r: any) => resolve(r.data),
          fail: () => resolve({ code: 1, message: '网络异常' }),
        })
      })
      if (res && res.code === 0) {
        wx.showToast({
          title: '已订阅，报告完成将微信通知',
          icon: 'success',
          duration: 2000,
        })
      } else {
        wx.showModal({
          title: '订阅登记失败',
          content: (res && res.message) || '请稍后重试',
          showCancel: false,
        })
      }
    } catch (_) {
      wx.showToast({ title: '订阅登记失败', icon: 'none' })
    }
  },

  /** 返回首页，后台继续生成；app.ts 全局轮询接管，报告生成完会弹应用内通知 */
  onExitToHome() {
    this.clearTimers()
    wx.switchTab({ url: '/pages/index/index' })
  },

  onGoHistory() {
    this.clearTimers()
    wx.reLaunch({ url: '/pages/history/history' })
  },

  onRetry() {
    this.clearTimers()
    this.setData(
      {
        status: 'chatting',
        failMsg: '',
        waitingDots: '',
        waitingHint: '',
      },
      () => {
        // v3：chatDone 即问诊结束信号
        if (this.data.chatDone) {
          this.onFinalize()
        }
      }
    )
  },
})
