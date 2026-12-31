<template>
  <!-- 扭蛋机抽奖大屏（Three.js 3D 场景 + HUD） -->
  <div class="stage-app gacha-home">
    <div ref="rootRef" class="stage-canvas-host">
      <video src="/stage/machine.webm" muted playsinline preload="auto" aria-hidden="true"></video>
      <div class="machine-brand">
        <svg viewBox="0 0 224 54" role="img" :aria-label="state.COMPANY">
          <text x="112" y="38" text-anchor="middle" :textLength="state.COMPANY.length > 6 ? 198 : undefined" lengthAdjust="spacingAndGlyphs">{{ state.COMPANY }}</text>
        </svg>
      </div>
    </div>
    <StageScreen v-if="state.ready" />
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import StageScreen from './StageScreen.vue'
import { state, pushQipao } from '@/lottery/bridge.js'
import { engine } from '@/lottery/engine.js'
import '@/lottery/stage.css'

const rootRef = ref(null)

onMounted(async () => {
  try {
    await engine.boot(rootRef.value)
  } catch (err) {
    console.error('[gashapon] 初始化失败：', err)
    pushQipao('初始化失败：' + (err && err.message ? err.message : err))
  }
})

onBeforeUnmount(() => {
  engine.dispose()
})
</script>
