export interface PendingReportSession {
  sessionId: string
  phone: string
  name: string
  createdAt: string
}

const STORAGE_KEY = 'pendingReportSessions'

export function readPendingReportSessions(): PendingReportSession[] {
  const raw = wx.getStorageSync(STORAGE_KEY)
  if (!Array.isArray(raw)) return []
  return raw.filter((item: any) => item && item.sessionId)
}

export function writePendingReportSessions(list: PendingReportSession[]) {
  wx.setStorageSync(STORAGE_KEY, list)
}

export function upsertPendingReportSession(session: PendingReportSession) {
  const current = readPendingReportSessions().filter(item => item.sessionId !== session.sessionId)
  current.unshift(session)
  writePendingReportSessions(current)
}

export function removePendingReportSession(sessionId: string) {
  const next = readPendingReportSessions().filter(item => item.sessionId !== sessionId)
  writePendingReportSessions(next)
}