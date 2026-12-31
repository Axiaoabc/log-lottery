/**
 * 扭蛋机大屏 ↔ log-lottery pinia store 的适配层
 *
 * 职责：
 *  - 把 pinia 中的人员 / 奖品 / 当前奖项 / 音乐配置，同步成大屏与 3D 引擎使用的响应式 state
 *  - 提供抽奖业务动作：选人（pickWinners）、提交本轮（commitRound）、重置（resetAll）、导出（exportResults）
 *
 * 说明：
 *  - 大屏 UI 与 engine.js 只依赖这里的 state / bridge，不直接操作 store 细节
 *  - store 的持久化（localStorage）由 log-lottery 原有 pinia 插件负责，无需额外处理
 */
import { reactive, watch } from 'vue'
import * as XLSX from 'xlsx'
import useStore from '@/store'
import { excludedUserIds } from '@/store/data'

export const state = reactive({
  ready: false, // 3D 场景与数据是否初始化完成
  prizes: [], // 映射后的奖品列表：[{ type, id, count, isUsedCount, isUsed, isShow, text, title, name, img }]
  COMPANY: '', // 机身铭牌 / 顶栏副标题
  topTitle: '', // 大屏标题（来自全局配置）
  users: [], // 参与人员（供右侧名单展示）：[[uid, name, department], ...]
  currentPrizeIndex: 0, // 当前抽取的奖项在 prizes 中的下标
  phase: 'idle', // idle | cranking | dropping | opening | revealed
  isLotting: false,
  spinning: false,
  currentTake: 0, // 本轮已预扣的名额（剩余数展示用）
  roundWinners: [], // 本轮中奖者（IPersonConfig[]）
  popup: null, // 结算弹窗数据：{ prize, winners }
  popupVisible: false,
  participants: 0, // 活动参与总人数
  audience: 5241, // 直播观看人数（展示用）
  musicPlaying: false, // 背景音乐是否播放中
  qipaoList: [] // 气泡提示队列
})

let qipaoSeq = 0

/** 弹出一条气泡提示（自动退场并移除） */
export function pushQipao(text) {
  const item = { id: ++qipaoSeq, text, anim: 'in' }
  state.qipaoList.push(item)
  window.setTimeout(() => {
    item.anim = 'out'
  }, 4000)
  window.setTimeout(() => {
    const idx = state.qipaoList.findIndex(q => q.id === item.id)
    if (idx > -1) state.qipaoList.splice(idx, 1)
  }, 5400)
}

/* ============================ store 适配 ============================ */

let stores = null
let stopFns = []

function ensureStores() {
  if (!stores) {
    const s = useStore()
    stores = {
      personConfig: s.personConfig,
      prizeConfig: s.prizeConfig,
      globalConfig: s.globalConfig
    }
  }
  return stores
}

/** 把奖品名称拆成「奖项 + 奖品名」：'一等奖-DJI Action6' -> { text: '一等奖', title: 'DJI Action6' } */
function splitName(name) {
  const s = String(name || '').trim()
  const m = s.match(/^(.+?)[-－—_:：]\s*(.+)$/)
  if (m) return { text: m[1].trim(), title: m[2].trim() }
  return { text: s, title: s }
}

function mapPrize(p, i) {
  const { text, title } = splitName(p.name)
  return {
    type: i + 1,
    id: p.id,
    count: p.count || 0,
    isUsedCount: p.isUsedCount || 0,
    isUsed: !!p.isUsed,
    isShow: p.isShow !== false,
    text,
    title,
    name: p.name || '',
    img: (p.picture && p.picture.url) || ''
  }
}

function syncAll() {
  if (!stores) return
  const { prizeConfig, personConfig, globalConfig } = stores

  const list = (prizeConfig.prizeConfig.prizeList || []).map(mapPrize)
  state.prizes = list

  const cur = prizeConfig.prizeConfig.currentPrize
  let idx = cur ? list.findIndex(p => p.id === cur.id) : -1
  if (idx < 0) idx = list.findIndex(p => p.isShow && !p.isUsed && p.isUsedCount < p.count)
  if (idx < 0) idx = Math.max(0, list.length - 1)
  state.currentPrizeIndex = idx

  const persons = personConfig.personConfig.allPersonList || []
  state.users = persons.map(p => [p.uid, p.name, p.department || ''])
  state.participants = persons.length

  const title = String(globalConfig.globalConfig.topTitle || '').trim()
  state.topTitle = title
  state.COMPANY = String(globalConfig.globalConfig.machineBrand || '').trim() || title || 'LUCKY DRAW'
  state.musicPlaying = !!(globalConfig.currentMusic && !globalConfig.currentMusic.paused)
}

/** 建立与 store 的连接并开始监听变化（幂等，可重复调用） */
function attach() {
  ensureStores()
  syncAll()
  stopFns.forEach(fn => fn())
  stopFns = []
  const { prizeConfig, personConfig, globalConfig } = stores
  stopFns.push(watch(() => prizeConfig.prizeConfig, syncAll, { deep: true }))
  stopFns.push(watch(() => personConfig.personConfig.allPersonList, syncAll, { deep: true }))
  stopFns.push(watch(() => [globalConfig.globalConfig.topTitle, globalConfig.globalConfig.machineBrand], syncAll))
  stopFns.push(watch(() => globalConfig.currentMusic, () => {
    state.musicPlaying = !!(globalConfig.currentMusic && !globalConfig.currentMusic.paused)
  }, { deep: true }))
}

function detach() {
  stopFns.forEach(fn => fn())
  stopFns = []
}

/* ============================ 业务动作 ============================ */

/**
 * 选出本轮中奖者（对应 log-lottery 原 startLottery 的选人逻辑）
 * 规则：
 *  - 抽奖池：当前奖项 isAll ? 未中此奖的人 : 未中奖的人；isExclude 时排除 excludedUserIds
 *  - 每轮最多抽 20 人，不超过奖项剩余名额；若配置了「单次抽取个数」分组，以第一个未抽完分组的剩余数为准
 *  - 人员不足 / 已抽完时返回 null 并给出气泡提示
 */
function pickWinners() {
  if (!stores) return null
  const { personConfig, prizeConfig } = stores
  const cfg = prizeConfig.prizeConfig
  let raw = cfg.prizeList.find(p => p.id === (cfg.currentPrize && cfg.currentPrize.id)) || cfg.currentPrize
  if (!raw) {
    pushQipao('请先到「奖品配置」中添加奖项')
    return null
  }
  if (raw.isUsed || (raw.count > 0 && raw.isUsedCount >= raw.count)) {
    const next = cfg.prizeList.find(p => !p.isUsed && p.isUsedCount < p.count)
    if (!next) {
      pushQipao('抽奖抽完了')
      return null
    }
    prizeConfig.setCurrentPrize(next)
    raw = next
  }

  // 抽奖池
  let pool = raw.isAll ? personConfig.getNotThisPrizePersonList : personConfig.getNotPersonList
  pool = (pool || []).slice()
  if (raw.isExclude) {
    pool = pool.filter(item => !excludedUserIds.includes(String(item.uid)))
  }

  const leftover = raw.count - raw.isUsedCount
  if (leftover <= 0) {
    pushQipao('该奖项已抽完')
    return null
  }
  if (pool.length <= 0) {
    pushQipao('没有可参与抽奖的人员，请检查人员名单')
    return null
  }
  if (pool.length < leftover) {
    pushQipao('抽奖人数不够')
    return null
  }

  // 每轮人数：优先取「单次抽取个数」分组，最多 20 人
  let perRound = leftover
  const sc = raw.separateCount
  if (sc && sc.enable && Array.isArray(sc.countList) && sc.countList.length > 0) {
    const group = sc.countList.find(g => g.isUsedCount < g.count)
    if (group) perRound = group.count - group.isUsedCount
  }
  const luckyCount = Math.max(1, Math.min(20, perRound, leftover))

  const winners = []
  for (let i = 0; i < luckyCount; i++) {
    const idx = Math.floor(Math.random() * pool.length)
    winners.push(pool.splice(idx, 1)[0])
  }
  pushQipao(`现在抽取 ${raw.name} ${luckyCount} 人`)

  const mapped = mapPrize(raw, cfg.prizeList.indexOf(raw))
  return { prize: mapped, raw, winners, luckyCount }
}

/**
 * 提交本轮中奖结果：写入中奖人员、更新奖项进度、自动推进到下一个未抽完的奖项
 * （对应 log-lottery 原 continueLottery 的落库逻辑）
 */
function commitRound(winners, roundPrize) {
  if (!stores || !Array.isArray(winners) || winners.length === 0) return
  const { personConfig, prizeConfig } = stores
  const cfg = prizeConfig.prizeConfig
  const id = (roundPrize && roundPrize.id) || (cfg.currentPrize && cfg.currentPrize.id)
  const prize = cfg.prizeList.find(p => p.id === id) || cfg.currentPrize
  if (!prize) return

  const n = winners.length
  const sc = prize.separateCount
  if (sc && sc.enable && Array.isArray(sc.countList) && sc.countList.length > 0) {
    for (const g of sc.countList) {
      if (g.isUsedCount < g.count) {
        g.isUsedCount = Math.min(g.count, g.isUsedCount + n)
        break
      }
    }
  }
  prize.isUsedCount = Math.min(prize.count, (prize.isUsedCount || 0) + n)
  if (prize.isUsedCount >= prize.count) {
    prize.isUsed = true
    prize.isUsedCount = prize.count
  }

  personConfig.addAlreadyPersonList(winners, prize)
  prizeConfig.updatePrizeConfig(prize)
  syncAll()
}

/** 重置抽奖进度：清空中奖记录与奖项进度，回到第一个奖项 */
function resetAll() {
  if (!stores) return
  const { personConfig, prizeConfig } = stores
  personConfig.resetAlreadyPerson()

  const list = prizeConfig.prizeConfig.prizeList || []
  list.forEach(p => {
    p.isUsedCount = 0
    p.isUsed = false
    if (p.separateCount && Array.isArray(p.separateCount.countList)) {
      p.separateCount.countList.forEach(g => {
        g.isUsedCount = 0
      })
    }
  })
  const first = list.find(p => p.isShow !== false) || list[0]
  if (first) prizeConfig.setCurrentPrize(first)
  prizeConfig.resetTemporaryPrize()
  syncAll()
}

/** 导出中奖结果 Excel（编号 / 姓名 / 部门 / 身份 / 获奖 / 获奖时间） */
function exportResults() {
  if (!stores) return
  const persons = stores.personConfig.personConfig.allPersonList || []
  const rows = persons
    .filter(p => p.isWin)
    .map(p => ({
      编号: p.uid,
      姓名: p.name,
      部门: p.department || '',
      身份: p.identity || '',
      是否中奖: '是',
      获奖: (p.prizeName || []).join(','),
      获奖时间: (p.prizeTime || []).join(',')
    }))
  if (!rows.length) {
    pushQipao('暂无中奖记录可导出')
    return
  }
  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '中奖名单')
  XLSX.writeFile(wb, '抽奖结果.xlsx')
}

/** 载入内置示例人员数据（对应原项目首页的「使用默认数据」） */
function useDefaultData() {
  if (!stores) return
  stores.personConfig.setDefaultPersonList()
  syncAll()
  pushQipao('已载入默认人员数据')
}

/** 切换背景音乐播放状态（实际播放由全局 PlayMusic 组件负责） */
function toggleMusic() {
  if (!stores) return
  const g = stores.globalConfig
  const cur = g.currentMusic || {}
  const item = cur.item || (g.globalConfig.musicList && g.globalConfig.musicList[0])
  if (!item) {
    pushQipao('暂无可播放的背景音乐，请先在「全局配置 → 音乐列表」中添加')
    return
  }
  g.setCurrentMusic(item, !!cur.paused)
}

export const bridge = {
  attach,
  detach,
  pickWinners,
  commitRound,
  resetAll,
  exportResults,
  useDefaultData,
  toggleMusic
}
