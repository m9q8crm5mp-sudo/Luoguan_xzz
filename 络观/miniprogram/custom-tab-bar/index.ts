// custom-tab-bar/index.ts
Component({
  data: {
    selected: 0,
    list: [
      { key: 'detect',  pagePath: '/pages/index/index',     text: '检测', iconOff: '/images/tabbar/detect.png',  iconOn: '/images/tabbar/detect_on.png' },
      { key: 'history', pagePath: '/pages/history/history', text: '历史', iconOff: '/images/tabbar/history.png', iconOn: '/images/tabbar/history_on.png' },
      { key: 'ai',      pagePath: '/pages/ai/ai',           text: 'AI',   iconOff: '/images/tabbar/ai.png',      iconOn: '/images/tabbar/ai_on.png' },
      { key: 'mine',    pagePath: '/pages/userInfo/userInfo', text: '我的', iconOff: '/images/tabbar/mine.png',  iconOn: '/images/tabbar/mine_on.png' },
    ],
  },

  methods: {
    onTap(e: any) {
      const index = Number(e.currentTarget.dataset.index)
      if (index === this.data.selected) return
      const item = this.data.list[index]
      if (!item) return
      wx.switchTab({
        url: item.pagePath,
        success: () => this.setData({ selected: index }),
      })
    },
  },
})
