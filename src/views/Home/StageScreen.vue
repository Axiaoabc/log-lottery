<template>
  <div class="stage-ui">
    <!-- 顶栏 -->
    <header class="topbar">
      <div class="logo">
        <div class="logo-mark"><i></i><i></i><i></i><i></i></div>
        <div class="logo-text">
          <b>LOG-LOTTERY</b>
          <span>{{ state.topTitle || state.COMPANY || 'LUCKY DRAW' }}</span>
        </div>
      </div>

      <div class="stats">
        <div class="stat-pill">
          <div class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="#bfe4ff" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.2"/><path d="M5 19c1.2-3.2 3.8-4.8 7-4.8s5.8 1.6 7 4.8"/></svg>
          </div>
          <div class="stat-body">
            <label>活动参与总人数 <em>Participants</em></label>
            <div class="stat-value"><span>{{ participantsText }}</span><small>人</small></div>
          </div>
        </div>
        <div class="stat-pill">
          <div class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="#bfe4ff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>
          </div>
          <div class="stat-body">
            <label>全网直播观看人数 <em>Audience</em></label>
            <div class="stat-value"><span>{{ audienceText }}</span><small>人</small></div>
          </div>
        </div>
      </div>

      <button class="music-btn" :class="{ on: playing }" type="button" :title="playing ? '暂停背景音乐' : '播放背景音乐'" @click="toggleMusic">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2.2"/><circle cx="17" cy="16" r="2.2"/></svg>
        <span>{{ playing ? '暂停音乐' : '背景音乐' }}</span>
      </button>
    </header>

    <!-- 空数据引导 -->
    <div v-if="state.ready && state.users.length === 0" class="empty-guide">
      <b>还没有参与人员</b>
      <p>请先到配置页导入人员名单，或直接使用内置示例数据体验扭蛋机抽奖</p>
      <div class="empty-actions">
        <button type="button" class="empty-btn primary" @click="useDefault">使用默认数据</button>
        <button type="button" class="empty-btn" @click="goConfig">前往配置导入</button>
      </div>
    </div>

    <!-- 左侧奖品列表 -->
    <aside class="panel prize-panel" :class="{ compact: prizeItems.length > 5 }">
      <div class="panel-tab"><i></i>奖品列表 <em>Prize list</em></div>
      <div class="panel-body">
        <div
          v-for="x in prizeItems"
          :key="x.p.type"
          class="prize-item"
          :class="{ shine: x.shine, done: x.done, hit: x.hit }"
        >
          <div class="prize-card">
            <img v-if="x.p.img" class="prize-img" :src="x.p.img" :alt="x.p.title || x.p.text" />
            <svg v-else class="prize-fallback" viewBox="0 0 48 48" fill="none" stroke="#24328f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="19" width="30" height="20" rx="3"/><path d="M9 25.5h30"/><path d="M24 19v20"/><path d="M24 19c-3.2-6.4-10.4-6.2-10.4-2.2S20.8 19 24 19c3.2 0 10.4 1.8 10.4-2.2S27.2 12.6 24 19z"/></svg>
            <div class="prize-info">
              <h4>{{ x.p.text }}</h4>
              <p>{{ x.p.title || '—' }}</p>
            </div>
            <span class="qty">x{{ x.remaining }}</span>
          </div>
          <svg v-if="x.shine" class="prize-bolt-svg" viewBox="0 0 300 160" preserveAspectRatio="none" aria-hidden="true">
            <path class="bolt-base" d="M6,142 L28,134 L42,150 L66,136 L84,152 L110,138 L134,152 L158,139 L182,151 L206,138 L230,150 L250,137 L270,148 L282,128 L272,112 L286,96 L274,78 L288,60 L276,42 L288,24 L280,6"/>
            <path class="bolt-flow" pathLength="100" d="M6,142 L28,134 L42,150 L66,136 L84,152 L110,138 L134,152 L158,139 L182,151 L206,138 L230,150 L250,137 L270,148 L282,128 L272,112 L286,96 L274,78 L288,60 L276,42 L288,24 L280,6"/>
            <path class="bolt-flow2" pathLength="100" d="M6,142 L28,134 L42,150 L66,136 L84,152 L110,138 L134,152 L158,139 L182,151 L206,138 L230,150 L250,137 L270,148 L282,128 L272,112 L286,96 L274,78 L288,60 L276,42 L288,24 L280,6"/>
            <path class="bolt-zap" d="M84,152 L76,138 L92,142"/>
            <path class="bolt-zap" d="M230,150 L246,134 L238,131"/>
            <path class="bolt-zap" d="M286,96 L268,104 L272,112"/>
            <path class="bolt-zap" d="M288,24 L272,30"/>
            <circle class="bolt-spark" cx="42" cy="150" r="1.9"/>
            <circle class="bolt-spark" cx="134" cy="152" r="1.7"/>
            <circle class="bolt-spark" cx="250" cy="137" r="2"/>
            <circle class="bolt-spark" cx="286" cy="96" r="1.8"/>
            <circle class="bolt-spark" cx="288" cy="24" r="1.6"/>
          </svg>
        </div>
      </div>
    </aside>

    <!-- 右侧活动人员表 -->
    <aside class="panel attendee-panel">
      <div class="panel-tab"><i></i>活动人员表 <em>Attendees</em></div>
      <div class="panel-body attendee-body">
        <div class="attendee-head"><span>姓名</span><span>工号</span><span>部门</span></div>
        <div class="attendee-viewport">
          <div class="attendee-list">
            <div v-for="row in attendeeRows" :key="row.key" class="attendee-row">
              <span>{{ row.name }}</span><span>{{ row.id }}</span><span>{{ row.dept }}</span>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- 摇杆提示 -->
    <div id="crankHint" class="crank-hint">
      <svg viewBox="0 0 24 24"><path d="M5 3l13 8.6-5.6 1.3L14.8 19l-2.5 1-2.3-5.8L5 17.4z" fill="#eaf2ff"/></svg>
      <span>点击启动</span>
    </div>

    <!-- 结算弹窗 -->
    <div class="popup-dim" :class="{ show: state.popupVisible }"></div>
    <div class="result-popup" :class="{ show: state.popupVisible, single: winners.length === 1, few: winners.length <= 6 }">
      <div class="rp-frame">
        <svg class="rp-bg" viewBox="0 0 1000 440" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="rpFrameGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#ffffff"/>
              <stop offset="0.45" stop-color="#cfdaff"/>
              <stop offset="1" stop-color="#8f9cff"/>
            </linearGradient>
            <linearGradient id="rpDarkGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="#1a2170"/>
              <stop offset="1" stop-color="#0d1244"/>
            </linearGradient>
          </defs>
          <polygon points="30,2 446,2 466,24 968,24 998,54 998,394 972,424 22,424 2,404 2,30" fill="url(#rpFrameGrad)"/>
          <polygon points="38,11 439,11 459,33 960,33 989,61 989,387 964,414 30,414 12,396 12,38" fill="url(#rpDarkGrad)"/>
          <polyline points="38,11 439,11 459,33 960,33 989,61 989,387 964,414 30,414 12,396 12,38 38,11" fill="none" stroke="rgba(255,255,255,0.82)" stroke-width="1.5"/>
          <rect x="0" y="248" width="9" height="44" fill="#eaf1ff"/>
          <rect x="2" y="254" width="4" height="32" fill="#7f8fff"/>
          <rect x="548" y="419" width="64" height="5" fill="#cfdaff" opacity="0.85"/>
          <rect x="620" y="419" width="24" height="5" fill="#8f9cff" opacity="0.85"/>
        </svg>
          <div class="rp-left">
            <h3>{{ popupTitle }}</h3>
            <div class="rp-sub"><span>{{ popupCaption }}</span></div>
            <div class="rp-art">
              <img v-if="popupImg" class="rp-prod" :src="popupImg" :alt="popupTitle" />
              <svg v-else viewBox="0 0 320 190">
                <defs>
                  <linearGradient id="bxA" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe1f0"/><stop offset="1" stop-color="#ffb6d9"/></linearGradient>
                  <linearGradient id="bxB" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d4ddff"/><stop offset="1" stop-color="#a2b3ff"/></linearGradient>
                  <linearGradient id="bxC" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8c8ff"/><stop offset="1" stop-color="#7f96ff"/></linearGradient>
                  <linearGradient id="bxD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e6d8ff"/><stop offset="1" stop-color="#b89cff"/></linearGradient>
                </defs>
                <ellipse cx="160" cy="174" rx="118" ry="11" fill="rgba(60,70,180,.22)"/>
                <polygon points="52,42 92,26 132,38 92,56" fill="#ffd9ec"/>
                <polygon points="52,42 92,56 92,96 52,82" fill="#c9d4ff"/>
                <polygon points="92,56 132,38 132,78 92,96" fill="#a8b8ff"/>
                <polygon points="108,52 182,34 256,58 182,80" fill="url(#bxA)"/>
                <polygon points="108,52 182,80 182,166 108,138" fill="url(#bxB)"/>
                <polygon points="182,80 256,58 256,144 182,166" fill="url(#bxC)"/>
                <path d="M182 80 L182 166" stroke="#fff" stroke-opacity=".45" stroke-width="2"/>
                <path d="M108 52 L182 80 L256 58" stroke="#fff" stroke-opacity=".5" stroke-width="2" fill="none"/>
                <text x="219" y="132" text-anchor="middle" font-size="52" font-weight="800" fill="#fff" fill-opacity=".95">?</text>
                <text x="145" y="128" text-anchor="middle" font-size="36" font-weight="800" fill="#fff" fill-opacity=".82">?</text>
                <polygon points="238,92 272,82 304,94 270,106" fill="url(#bxD)"/>
                <polygon points="238,92 270,106 270,158 238,144" fill="#cbb8ff"/>
                <polygon points="270,106 304,94 304,146 270,158" fill="#a98cff"/>
                <text x="287" y="136" text-anchor="middle" font-size="26" font-weight="800" fill="#fff" fill-opacity=".9">?</text>
                <circle cx="64" cy="112" r="13" fill="#ffd76a" stroke="#e8a92e" stroke-width="2.5"/>
                <text x="64" y="118" text-anchor="middle" font-size="14" font-weight="800" fill="#b4770f">¥</text>
                <circle cx="276" cy="52" r="10" fill="#ffd76a" stroke="#e8a92e" stroke-width="2"/>
                <text x="276" y="57" text-anchor="middle" font-size="11" font-weight="800" fill="#b4770f">¥</text>
                <path d="M84 24 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z" fill="#fff"/>
                <path d="M298 70 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" fill="#fff"/>
                <path d="M120 168 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5z" fill="#ffd76a"/>
              </svg>
            </div>
          </div>
          <div class="rp-right">
            <div class="rp-head"><span>{{ popupTier }}</span><em>×{{ winners.length }}</em></div>
            <div class="rp-list">
              <div
                v-for="(w, i) in winners"
                :key="i"
                class="rp-chip"
                :style="{ animationDelay: (i * 0.045) + 's' }"
              >
                <b>{{ w.name }}</b>
                <small>{{ winners.length === 1 ? ((w.uid ? '工号 ' + w.uid : '') + (w.department ? ' · ' + w.department : '')) : (w.department || w.identity || '') }}</small>
              </div>
            </div>
          </div>
        <div class="rp-mascot">
          <svg viewBox="0 0 150 150">
            <g transform="translate(75 84)">
              <g>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffe08a" transform="rotate(0)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffb3d1" transform="rotate(36)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#9fd8ff" transform="rotate(72)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#cdb5ff" transform="rotate(108)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffe08a" transform="rotate(144)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffb3d1" transform="rotate(180)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#9fd8ff" transform="rotate(216)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#cdb5ff" transform="rotate(252)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffe08a" transform="rotate(288)"/>
                <ellipse cx="0" cy="-48" rx="15" ry="28" fill="#ffb3d1" transform="rotate(324)"/>
              </g>
              <circle r="35" fill="#fff8f4" stroke="#ffc9df" stroke-width="4"/>
              <ellipse cx="-12" cy="-6" rx="5.5" ry="7.5" fill="#2c2470"/>
              <ellipse cx="12" cy="-6" rx="5.5" ry="7.5" fill="#2c2470"/>
              <circle cx="-14" cy="-9" r="2" fill="#fff"/>
              <circle cx="10" cy="-9" r="2" fill="#fff"/>
              <circle cx="-22" cy="8" r="6" fill="#ffb3d1" opacity=".8"/>
              <circle cx="22" cy="8" r="6" fill="#ffb3d1" opacity=".8"/>
              <path d="M-11 10 Q0 24 11 10 Z" fill="#3a2a78"/>
              <path d="M-6 15 Q0 21 6 15 Q0 12 -6 15Z" fill="#ff8fb8"/>
              <path d="M46 -42 l4 9 9 4 -9 4 -4 9 -4 -9 -9 -4 9 -4z" fill="#ffe08a"/>
            </g>
          </svg>
        </div>
      </div>
      <button class="rp-close" type="button" aria-label="关闭" @click="engine.closePopup()">×</button>
    </div>
    <div class="glitch-bars"></div>

    <!-- 气泡提示 -->
    <div class="toast-stack">
      <div v-for="q in state.qipaoList" :key="q.id" class="toast" :class="{ out: q.anim === 'out' }">{{ q.text }}</div>
    </div>

    <!-- 底部操作 -->
    <footer class="bottom-bar">
      <div class="tool-row">
        <button class="tool-btn" type="button" :disabled="!canReLottery" @click="engine.reLottery()">重新抽奖</button>
        <button class="tool-btn" type="button" :disabled="busy" @click="engine.saveAndExport()">导出结果</button>
        <button class="tool-btn" type="button" :disabled="busy" @click="engine.reset()">重置</button>
        <button class="tool-btn" type="button" @click="goConfig">配置</button>
      </div>
      <button class="next-btn" type="button" :disabled="busy" @click="onMain">
        <span class="tri"><i></i><i></i></span>
        <span>{{ mainLabel }}</span>
      </button>
    </footer>

    <div v-if="!state.ready" class="stage-loading">INITIALIZING STAGE…</div>
  </div>
</template>

<script setup>
/**
 * 抽奖大屏 HUD：顶栏统计、左侧奖品列表、右侧人员表、结算弹窗、底部操作区
 * 数据来自 bridge（pinia store 适配层），交互转发给 engine。
 */
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { state, bridge } from '@/lottery/bridge.js'
import { engine } from '@/lottery/engine.js'

const router = useRouter()

/* ---------- 顶部统计数字滚动 ---------- */
const participantsText = ref('00000')
const audienceText = ref('00000')
let statRafA = 0
let statRafB = 0

function animateNumber(target, setter, dur, slot) {
  const t0 = performance.now()
  const tick = now => {
    const k = Math.min(1, (now - t0) / dur)
    const v = Math.round(target * (1 - Math.pow(1 - k, 3)))
    setter(String(v).padStart(5, '0'))
    if (k < 1) {
      if (slot === 'a') statRafA = requestAnimationFrame(tick)
      else statRafB = requestAnimationFrame(tick)
    }
  }
  if (slot === 'a') statRafA = requestAnimationFrame(tick)
  else statRafB = requestAnimationFrame(tick)
}

watch(
  () => [state.ready, state.participants],
  ([ready, people]) => {
    if (!ready) return
    cancelAnimationFrame(statRafA)
    animateNumber(people || 0, v => (participantsText.value = v), 1400, 'a')
  },
  { immediate: true }
)
watch(
  () => state.ready,
  ready => {
    if (!ready) return
    cancelAnimationFrame(statRafB)
    animateNumber(state.audience || 0, v => (audienceText.value = v), 1700, 'b')
  },
  { immediate: true }
)

/* ---------- 背景音乐（实际播放由全局 PlayMusic 组件负责，这里只切换 store 状态） ---------- */
const playing = computed(() => state.musicPlaying)
function toggleMusic() {
  bridge.toggleMusic()
}

onBeforeUnmount(() => {
  cancelAnimationFrame(statRafA)
  cancelAnimationFrame(statRafB)
})

/* ---------- 奖品列表：高奖在上、低奖在下，当前奖项激活 ---------- */
const prizeItems = computed(() =>
  state.prizes
    .map((p, i) => ({ p, i }))
    .reverse()
    .filter(x => x.p.isShow !== false)
    .map(x => {
      const take = x.i === state.currentPrizeIndex ? state.currentTake : 0
      const remaining = Math.max(0, (x.p.count || 0) - (x.p.isUsedCount || 0) - take)
      const shine = x.i === state.currentPrizeIndex
      const done = !!x.p.isUsed || (remaining <= 0 && !shine)
      const hit = !!(state.popupVisible && state.popup && state.popup.prize && state.popup.prize.id === x.p.id)
      return { p: x.p, i: x.i, remaining, shine, done, hit }
    })
)

/* ---------- 人员表 ---------- */
const attendeeRows = computed(() => {
  const users = state.users || []
  const max = Math.min(users.length, 40)
  const rows = []
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < max; i++) {
      const u = users[i] || []
      rows.push({ key: r + '-' + i, name: u[1] || '', id: u[0] || '', dept: u[2] || '' })
    }
  }
  return rows
})

/* ---------- 结算弹窗 ---------- */
const winners = computed(() => (state.popup && state.popup.winners) || [])
const popupPrize = computed(() => (state.popup && state.popup.prize) || null)
const popupTitle = computed(() => {
  const p = popupPrize.value
  if (!p) return ''
  return p.title || p.text || '恭喜中奖'
})
const popupTier = computed(() => {
  const p = popupPrize.value
  return p ? (p.text || '中奖名单') : ''
})
const popupImg = computed(() => {
  const p = popupPrize.value
  return p && p.img ? p.img : ''
})
const popupCaption = computed(() => {
  const p = popupPrize.value
  const s = p ? (p.text || '') + (p.title || '') : ''
  return s.includes('盲盒') || s.includes('周边') ? '超值盲盒 等你解锁' : '恭喜中奖 好运连连'
})

/* ---------- 底部操作 ---------- */
const busy = computed(() => ['cranking', 'dropping', 'opening'].includes(state.phase))
const mainLabel = computed(() => {
  if (busy.value) return '抽奖中…'
  return state.roundWinners.length > 0 ? '继续抽奖' : '开始抽奖'
})
const canReLottery = computed(() => !busy.value && state.roundWinners.length > 0)

function onMain() {
  if (!busy.value) engine.startDraw()
}

function goConfig() {
  if (busy.value) return
  router.push('/config')
}

function useDefault() {
  if (busy.value) return
  bridge.useDefaultData()
}
</script>
