// pages/ai/ai.ts
import request, { requestStream } from '../../utils/request'
import { getAvatarPathWithBust } from '../../utils/avatar'

interface ReportItem {
  reportId: string
  createTime: string
  createTimeStr: string
  pdfUrl: string
}

interface Message {
  id: string
  role: 'user' | 'ai'
  content: string
  typing: boolean
}

Page({
  data: {
    quickQuestions: ['这份报告最需要注意什么？', '我的体质偏哪一类？', '饮食上有什么建议？'],
    pageIn: false,
    nameInitial: '',
    avatarUrl: '',
    reportList: [] as ReportItem[],
    selectedReport: null as ReportItem | null,
    showPicker: false,
    messages: [] as Message[],
    inputText: '',
    canSend: false,
    aiTyping: false,
    scrollTo: '',
    keyboardHeight: 0,
    inputBarHeight: 148  // 底部输入栏高度(rpx)，用于 chat-area bottom
  },

  _msgIdCounter: 0,

  onLoad() {
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' }); return
    }
    const name: string = wx.getStorageSync('name') || '用'
    this.setData({
      nameInitial: name.charAt(0),
      avatarUrl: getAvatarPathWithBust(),
    })
    this.loadReportList()
  },

  onShow() {
    const tabBar = (this as any).getTabBar && (this as any).getTabBar()
    if (tabBar) tabBar.setData({ selected: 2 })
    this.setData({ pageIn: false })
    setTimeout(() => this.setData({ pageIn: true }), 16)
    if (!wx.getStorageSync('token')) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    // 用户可能在 userInfo 页换了头像，回到本页时刷新
    this.setData({ avatarUrl: getAvatarPathWithBust() })
  },

  // ===== 报告列表 =====
  async loadReportList() {
    try {
      const phone = (wx.getStorageSync('phone') as string) || ''
      if (!phone) {
        this.setData({ reportList: [] })
        return
      }

      const data: ReportItem[] = await request({ url: `/api/report/list?phone=${phone}` })
      const list = data.map(item => ({
        ...item,
        createTimeStr: this.formatTime(item.createTime)
      }))
      this.setData({ reportList: list })
    } catch (_) {}
  },

  formatTime(str: string): string {
    const d = new Date(str)
    if (isNaN(d.getTime())) return str
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  },

  onSelectReport() {
    this.loadReportList()
    this.setData({ showPicker: true })
  },

  closePicker() {
    this.setData({ showPicker: false })
  },

  onPickReport(e: any) {
    const idx: number = e.currentTarget.dataset.index
    const selected = this.data.reportList[idx]
    this.setData({ selectedReport: selected, showPicker: false })
    // 切换报告时清空对话
    this.setData({ messages: [] })
    this.pushAiMsg(`好的，您${selected.createTimeStr}的这份报告我已经看到啦。您可以问我报告里任何看不懂的字眼，或者想了解自己身体状况，我都会用大白话给您讲明白。您想先从哪里聊起呢？`)
  },

  noop() {},

  // ===== 对话 =====
  onInputChange(e: any) {
    const inputText = e.detail.value || ''
    this.setData({ inputText, canSend: !!inputText.trim() && !this.data.aiTyping })
  },

  onKeyboardShow(e: any) {
    this.setData({ keyboardHeight: e.detail.height || 0 })
    this.scrollToBottom()
  },

  onKeyboardHide() {
    this.setData({ keyboardHeight: 0 })
  },

  // 快捷提问：填入问题后直接发送
  onQuickAsk(e: any) {
    const q = String((e.currentTarget.dataset.q) || '')
    if (!q || this.data.aiTyping) return
    this.setData({ inputText: q, canSend: true }, () => this.onSend())
  },

  async onSend() {
    const text = this.data.inputText.trim()
    if (!text || this.data.aiTyping) return

    if (!this.data.selectedReport) {
      wx.showToast({ title: '请先选择一份体检报告', icon: 'none' }); return
    }

    // 清空输入框，添加用户消息
    this.setData({ inputText: '', canSend: false })
    this.pushUserMsg(text)

    // 添加 AI typing 占位消息
    const typingId = this.addTypingMsg()
    this.setData({ aiTyping: true, canSend: false })

    let acc = ''           // 已累积的回复文本
    let gotAnything = false
    let flushTimer: any = null

    // 增量到达很密，攒一帧再 setData，避免逐字 setData 卡顿。
    const flush = () => {
      flushTimer = null
      this.appendTypingMsg(typingId, acc)
    }
    const scheduleFlush = () => {
      if (flushTimer) return
      flushTimer = setTimeout(flush, 60)
    }

    const finishWith = (fallback?: string) => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
      const finalText = gotAnything ? acc : (fallback || '抱歉，暂时无法获取回复。')
      this.replaceTypingMsg(typingId, finalText)
      this.setData({ aiTyping: false, canSend: !!this.data.inputText.trim() })
    }

    requestStream({
      url: '/api/ai/analyze/stream',
      method: 'POST',
      data: {
        question: text,
        reportId: this.data.selectedReport!.reportId,
      },
      onDelta: (chunk) => {
        gotAnything = true
        acc += chunk
        scheduleFlush()
      },
      onDone: () => finishWith(),
      onError: (msg) => finishWith(msg || '网络异常，请稍后重试。'),
    })
  },

  onClearChat() {
    wx.showModal({
      title: '清空对话',
      content: '确认清空所有聊天记录？',
      success: (res) => {
        if (res.confirm) {
          this.setData({ messages: [] })
        }
      }
    })
  },

  // ===== 消息辅助方法 =====
  newId(): string {
    return `msg_${++this._msgIdCounter}_${Date.now()}`
  },

  pushUserMsg(content: string) {
    const msg: Message = { id: this.newId(), role: 'user', content, typing: false }
    this.setData({ messages: [...this.data.messages, msg] })
    this.scrollToBottom()
  },

  pushAiMsg(content: string) {
    const msg: Message = { id: this.newId(), role: 'ai', content, typing: false }
    this.setData({ messages: [...this.data.messages, msg] })
    this.scrollToBottom()
  },

  addTypingMsg(): string {
    const id = this.newId()
    const msg: Message = { id, role: 'ai', content: '', typing: true }
    this.setData({ messages: [...this.data.messages, msg] })
    this.scrollToBottom()
    return id
  },

  // 流式过程中更新内容：一旦有文字就关闭打字动画，改为展示已收到的文本。
  appendTypingMsg(id: string, content: string) {
    const messages = this.data.messages.map((m: Message) =>
      m.id === id ? { ...m, content, typing: false } : m
    )
    this.setData({ messages })
    this.scrollToBottom()
  },

  replaceTypingMsg(id: string, content: string) {
    const messages = this.data.messages.map((m: Message) =>
      m.id === id ? { ...m, content, typing: false } : m
    )
    this.setData({ messages })
    this.scrollToBottom()
  },

  scrollToBottom() {
    this.setData({ scrollTo: 'chat-bottom' })
  }
})
