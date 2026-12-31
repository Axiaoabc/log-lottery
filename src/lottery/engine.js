/**
 * 抽奖 3D 引擎（抽奖大屏版）
 *
 * 职责：
 *  - 搭建 3D 场景：胶囊舱 / 抽大奖灯牌 / 舱门环 / 摇杆 / 多层舞台 / 环境光与泛光
 *  - 抽奖流程时序：摇杆前后摇动 -> 胶囊逐颗出仓 -> 开壳 -> 故障转场 -> 结算弹窗
 *  - 数据读写通过 ./bridge.js 对接 log-lottery 的 pinia store（人员 / 奖品 / 中奖记录）
 *
 * 边界：
 *  - 引擎内部创建的 canvas / 网格不进入 Vue 响应式；展示状态统一写入 bridge.state，由组件响应。
 */
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { state, pushQipao, bridge } from './bridge.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOutCubic = t => 1 - Math.pow(1 - t, 3)

const QS = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams('')
const FAST = QS.has('fast')
const CRANK_T = FAST ? 0.22 : 2.4
const DROP_SINGLE = FAST ? 0.2 : 1.45
const DROP_FLIGHT = FAST ? 0.2 : 1.15
const DROP_STAGGER = FAST ? 0.01 : 0.16
const OPEN_T = FAST ? 0.2 : 0.95
const OPEN_STAGGER = FAST ? 0.005 : 0.05

/* ============================ stage factory ============================ */

function createStage(container) {
  /* ---------- flow state ---------- */
  const video = container.querySelector('video')
  let orbitView = false
  let phase = 'idle'
  let phaseT = 0
  let elapsed = 0
  let pendingWinners = [] // 本轮已抽出但尚未提交的中奖者
  let roundPrize = null // 本轮奖项快照
  let roundWinners = [] // 本轮中奖者（用于弹窗/重抽）
  let batchSize = 1
  let batch = []
  let cardShown = false
  let camPush = 0
  let glitchTimerA = 0
  let glitchTimerB = 0
  let hintEl = null
  let flowAngle = 0

  function setPhase(p) {
    phase = p
    state.phase = p
    if (p === 'cranking' && !orbitView) {
      video.play().catch(() => { orbitView = true })
    } else if (p === 'idle') {
      video.pause()
      video.currentTime = 0
    }
  }

  /* ---------- renderer / scene / camera ---------- */
  const canvas = document.createElement('canvas')
  canvas.id = 'scene'
  container.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  const DPR = Math.min(window.devicePixelRatio || 1, 2)
  renderer.setPixelRatio(DPR)
  renderer.setSize(container.clientWidth, container.clientHeight)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.86
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()

  function makeBackdrop() {
    const c = document.createElement('canvas')
    c.width = 1024; c.height = 1024
    const g = c.getContext('2d')
    const grad = g.createRadialGradient(512, 520, 30, 512, 512, 820)
    grad.addColorStop(0, '#10153f')
    grad.addColorStop(0.4, '#080b26')
    grad.addColorStop(1, '#02030e')
    g.fillStyle = grad; g.fillRect(0, 0, 1024, 1024)

    const glowL = g.createRadialGradient(120, 560, 20, 120, 560, 460)
    glowL.addColorStop(0, 'rgba(66, 104, 255, 0.14)')
    glowL.addColorStop(1, 'rgba(66, 104, 255, 0)')
    g.fillStyle = glowL; g.fillRect(0, 0, 1024, 1024)

    const glowR = g.createRadialGradient(900, 520, 20, 900, 520, 460)
    glowR.addColorStop(0, 'rgba(140, 90, 255, 0.2)')
    glowR.addColorStop(1, 'rgba(128, 82, 255, 0)')
    g.fillStyle = glowR; g.fillRect(0, 0, 1024, 1024)

    const glowB = g.createRadialGradient(512, 660, 30, 512, 660, 520)
    glowB.addColorStop(0, 'rgba(120, 130, 255, 0.2)')
    glowB.addColorStop(0.5, 'rgba(100, 90, 255, 0.08)')
    glowB.addColorStop(1, 'rgba(80, 90, 255, 0)')
    g.fillStyle = glowB; g.fillRect(0, 0, 1024, 1024)

    g.save()
    g.translate(512, 620)
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2 + (i % 3) * 0.02
      const len = 520 + (i % 5) * 90
      const w = 0.012 + (i % 4) * 0.008
      const lg = g.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len)
      const alpha = 0.028 + (i % 4) * 0.014
      lg.addColorStop(0, 'rgba(170, 200, 255, ' + alpha + ')')
      lg.addColorStop(1, 'rgba(170, 200, 255, 0)')
      g.strokeStyle = lg
      g.lineWidth = w * 30
      g.beginPath()
      g.moveTo(Math.cos(a) * 90, Math.sin(a) * 90)
      g.lineTo(Math.cos(a) * len, Math.sin(a) * len)
      g.stroke()
    }
    g.restore()

    // 横向速度线
    for (let i = 0; i < 18; i++) {
      const y = 470 + Math.random() * 220
      const x0 = Math.random() * 520
      const w = 180 + Math.random() * 440
      const lg = g.createLinearGradient(x0, 0, x0 + w, 0)
      lg.addColorStop(0, 'rgba(170, 200, 255, 0)')
      lg.addColorStop(0.5, 'rgba(200, 220, 255, ' + (0.03 + Math.random() * 0.05) + ')')
      lg.addColorStop(1, 'rgba(170, 200, 255, 0)')
      g.fillStyle = lg
      g.fillRect(x0, y, w, 1.5 + Math.random() * 2)
    }

    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  const backdrop = makeBackdrop()

  const camera = new THREE.PerspectiveCamera(33, container.clientWidth / container.clientHeight, 0.1, 60)
  const cam = { az: 0, pol: 1.45, dist: 4.05, target: new THREE.Vector3(0, 0.62, 0) }

  // 带 MSAA 的渲染目标 + 正确像素比，避免后处理把画面糊掉
  const renderTarget = new THREE.WebGLRenderTarget(container.clientWidth, container.clientHeight, {
    type: THREE.HalfFloatType,
    samples: 4
  })
  const composer = new EffectComposer(renderer, renderTarget)
  composer.setPixelRatio(DPR)
  composer.setSize(container.clientWidth, container.clientHeight)
  composer.addPass(new RenderPass(scene, camera))
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(container.clientWidth, container.clientHeight), 0.22, 0.42, 0.92)
  composer.addPass(bloomPass)
  composer.addPass(new OutputPass())

  function buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(renderer)
    const s = new THREE.Scene()
    s.background = new THREE.Color(0x070a26)
    const panels = [
      [0xffffff, 4.6, 6, 6, [0, 5, 0]],
      [0xbfe4ff, 4.2, 0.9, 5, [-3.6, 1.6, 2.2]],
      [0xffffff, 5.2, 0.55, 4.2, [-2.3, 1.8, 3.0]],
      [0xa98cff, 3.2, 0.8, 4.5, [3.6, 1.7, 1.8]],
      [0x8fb0ff, 2.2, 5, 1.6, [0, 1.4, -4]],
      [0xdfeaff, 1.4, 3, 1.2, [0.5, 1.2, 4]]
    ]
    for (const [hex, mult, w, h, pos] of panels) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(mult), side: THREE.DoubleSide })
      )
      m.position.set(pos[0], pos[1], pos[2])
      m.lookAt(0, 1, 0)
      s.add(m)
    }
    const tex = pmrem.fromScene(s, 0.03).texture
    pmrem.dispose()
    return tex
  }
  scene.environment = buildEnvironment()

  /* ---------- lights ---------- */
  scene.add(new THREE.HemisphereLight(0xc2c6ff, 0x100c34, 0.3))

  const keyLight = new THREE.DirectionalLight(0xf2f6ff, 1.35)
  keyLight.position.set(2.2, 3.4, 3.2)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(2048, 2048)
  keyLight.shadow.camera.near = 0.5
  keyLight.shadow.camera.far = 12
  keyLight.shadow.camera.left = -1.7
  keyLight.shadow.camera.right = 1.7
  keyLight.shadow.camera.top = 2.2
  keyLight.shadow.camera.bottom = -0.6
  keyLight.shadow.bias = -0.0004
  keyLight.shadow.normalBias = 0.015
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(0x8f9cff, 0.3)
  fillLight.position.set(-2.6, 1.8, 2.0)
  scene.add(fillLight)

  const rimA = new THREE.PointLight(0x7fb8ff, 5, 8, 2)
  rimA.position.set(-1.6, 1.5, -1.2)
  scene.add(rimA)

  const rimB = new THREE.PointLight(0xb48cff, 5, 8, 2)
  rimB.position.set(1.6, 1.2, -0.8)
  scene.add(rimB)

  const chamberLight = new THREE.PointLight(0xc0dcff, 0.08, 1.6, 2)
  chamberLight.position.set(0, 0.72, 0.15)
  scene.add(chamberLight)

  const glow = new THREE.PointLight(0xd0ecff, 0, 2.4, 2)
  glow.position.set(0, 0.42, 0.86)
  scene.add(glow)

  /* ---------- materials ---------- */
  const energyMats = []
  function neonMat(hex, mult = 1.5, track = false) {
    const base = new THREE.Color(hex)
    const m = new THREE.MeshBasicMaterial({ color: base.clone().multiplyScalar(mult) })
    m.userData = { base, mult, track }
    if (track) energyMats.push(m)
    return m
  }
  function setEnergy(k) {
    for (const m of energyMats) m.color.copy(m.userData.base).multiplyScalar(m.userData.mult * k)
  }

  const C = {
    cyan: 0x6fdcff, blue: 0x5f7dff, violet: 0xa58cff, pink: 0xff9ed6,
    white: 0xeef2ff, deep: 0x161c5e
  }

  const NEON = {
    cyan: neonMat(C.cyan, 0.85),
    cyanDim: neonMat(C.cyan, 0.48),
    white: neonMat(C.white, 0.92),
    violet: neonMat(C.violet, 0.8),
    violetDim: neonMat(C.violet, 0.45),
    pink: neonMat(C.pink, 0.8)
  }

  const M = {
    hull: new THREE.MeshStandardMaterial({ color: 0x1e2478, metalness: 0.9, roughness: 0.24, envMapIntensity: 1.2 }),
    tierA: new THREE.MeshStandardMaterial({ color: 0x3a3fae, metalness: 0.72, roughness: 0.28, envMapIntensity: 1.1 }),
    tierB: new THREE.MeshStandardMaterial({ color: 0x565bd6, metalness: 0.74, roughness: 0.26, envMapIntensity: 1.15 }),
    hull2: new THREE.MeshStandardMaterial({ color: 0x3c44b4, metalness: 0.92, roughness: 0.22, envMapIntensity: 1.2 }),
    lilac: new THREE.MeshStandardMaterial({ color: 0xc4c8f5, metalness: 0.35, roughness: 0.3, envMapIntensity: 1.0, emissive: 0x2f3aa8, emissiveIntensity: 0.08 }),
    deep: new THREE.MeshStandardMaterial({ color: 0x141a56, metalness: 0.75, roughness: 0.3 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x080b2a, metalness: 0.6, roughness: 0.5 }),
    floor: new THREE.MeshBasicMaterial({ color: 0x090b27 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xffffff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.16, transmission: 0, thickness: 0.04, ior: 1.5,
      attenuationColor: new THREE.Color(0x7fc8ff), attenuationDistance: 0.45,
      clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.9, specularIntensity: 1, depthWrite: false
    }),
    knob: new THREE.MeshPhysicalMaterial({ color: 0xeaf2ff, roughness: 0.16, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0x4a72ff, emissiveIntensity: 0.15 })
  }

  /* ---------- floor ---------- */
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 96), M.floor)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  // 断续弧段光环（HUD 刻度感，取代粗亮圆环）
  function addDashedRing(radius, tube, mat, count, arcFrac, y = 0.008) {
    const arc = ((Math.PI * 2) / count) * arcFrac
    const geo = new THREE.TorusGeometry(radius, tube, 6, 8, arc)
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat)
      m.rotation.set(Math.PI / 2, 0, (i / count) * Math.PI * 2)
      m.position.y = y
      scene.add(m)
    }
  }
  addDashedRing(0.98, 0.006, neonMat(C.cyan, 0.6), 28, 0.42)
  addDashedRing(1.16, 0.008, neonMat(C.white, 0.6), 12, 0.34)
  addDashedRing(1.42, 0.0045, neonMat(C.cyan, 0.5), 48, 0.22)
  addDashedRing(1.86, 0.003, neonMat(C.violet, 0.42), 24, 0.18)

  // 底座外圈亮白放射灯条
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2
    const long = i % 2 === 0
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.004, long ? 0.18 : 0.1), neonMat(C.white, 0.95))
    bar.position.set(Math.sin(a) * 0.9, 0.011, Math.cos(a) * 0.9)
    bar.rotation.y = a
    scene.add(bar)
  }

  // 地面细放射光条：低亮度、细长，从舞台外缘向远处延伸
  ;(function addStreaks() {
    const geo = new THREE.PlaneGeometry(1, 1)
    const colors = [C.blue, C.cyan, C.violet, C.blue]
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + (Math.random() - 0.5) * 0.08
      const len = 2.4 + Math.random() * 2.2
      const w = 0.012 + Math.random() * 0.022
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colors[i % colors.length]).multiplyScalar(0.55 + Math.random() * 0.35),
        transparent: true, opacity: 0.05 + Math.random() * 0.08,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.scale.set(len, w, 1)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.x = 1.02 + len / 2
      const g = new THREE.Group()
      g.rotation.y = -a
      g.add(mesh)
      scene.add(g)
    }
  })()

  function makeGlowTexture() {
    const c = document.createElement('canvas')
    c.width = 256; c.height = 256
    const g = c.getContext('2d')
    const grad = g.createRadialGradient(128, 128, 6, 128, 128, 128)
    grad.addColorStop(0, 'rgba(140, 150, 255, 0.55)')
    grad.addColorStop(0.42, 'rgba(110, 100, 255, 0.22)')
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 5.0),
    new THREE.MeshBasicMaterial({ map: makeGlowTexture(), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false })
  )
  pool.rotation.x = -Math.PI / 2
  pool.position.y = 0.003
  scene.add(pool)

  /* ---------- platform ---------- */
  function addTier(rTop, rBottom, h, y, mat) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 80), mat)
    m.position.y = y
    m.castShadow = true
    m.receiveShadow = true
    scene.add(m)
    return m
  }
  addTier(0.70, 0.76, 0.10, 0.05, M.tierA)
  addTier(0.60, 0.64, 0.08, 0.14, M.tierB)
  addTier(0.50, 0.53, 0.08, 0.22, M.tierA)

  function addTierRing(radius, tube, mat, y) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 10, 140), mat)
    m.rotation.x = Math.PI / 2
    m.position.y = y
    scene.add(m)
    return m
  }
  addTierRing(1.58, 0.018, neonMat(C.blue, 1.25), 0.012)
  addTierRing(1.12, 0.045, M.tierB, 0.012)
  addTierRing(1.05, 0.008, neonMat(C.violet, 1.3), 0.012)
  addTierRing(0.705, 0.013, neonMat(C.white, 1.05), 0.10)
  addTierRing(0.605, 0.010, neonMat(C.white, 1.0), 0.18)
  addTierRing(0.505, 0.012, neonMat(C.cyan, 0.9), 0.26)

  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2
    const dash = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.016, 0.012),
      i % 3 === 0 ? neonMat(C.white, 1.0) : neonMat(C.cyan, 0.75)
    )
    dash.position.set(Math.sin(a) * 0.715, 0.06, Math.cos(a) * 0.715)
    dash.rotation.y = a
    scene.add(dash)
  }

  /* ---------- machine ---------- */
  const machine = new THREE.Group()
  scene.add(machine)

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.47, 0.14, 72), M.hull2)
  base.position.y = 0.33
  base.castShadow = true; base.receiveShadow = true
  machine.add(base)

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.PI / 12
    if (Math.cos(a) > 0.9) continue
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.075, 0.012), i % 2 ? neonMat(C.white, 1.35) : neonMat(C.cyan, 1.15))
    slit.position.set(Math.sin(a) * 0.447, 0.33, Math.cos(a) * 0.447)
    slit.rotation.y = a
    machine.add(slit)
  }

  function makeLogoTexture(company) {
    const c = document.createElement('canvas')
    c.width = 1024; c.height = 256
    const g = c.getContext('2d')
    g.clearRect(0, 0, 1024, 256)
    g.textAlign = 'center'; g.textBaseline = 'middle'
    const grad = g.createLinearGradient(0, 30, 0, 220)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.55, '#bfe8ff')
    grad.addColorStop(1, '#4f8cff')
    g.fillStyle = grad
    const name = company
    let size = 122
    g.font = '700 ' + size + 'px Consolas, "Segoe UI", sans-serif'
    while (g.measureText(name).width > 900 && size > 52) {
      size -= 6
      g.font = '700 ' + size + 'px Consolas, "Segoe UI", sans-serif'
    }
    g.fillText(name, 512, 104, 920)
    g.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif'
    g.fillStyle = 'rgba(200, 235, 255, 0.95)'
    g.fillText('L U C K Y   D R A W  ·  抽 奖', 512, 212)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = renderer.capabilities.getMaxAnisotropy()
    return t
  }
  const logoBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.434, 0.465, 0.085, 48, 1, true, -0.44, 0.88),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: new THREE.Color(0xffffff).multiplyScalar(1.0), side: THREE.FrontSide })
  )
  logoBand.position.y = 0.33
  machine.add(logoBand)

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.07, 64), M.lilac)
  collar.position.y = 0.435
  collar.castShadow = true
  machine.add(collar)
  const collarTopRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.009, 8, 120), neonMat(C.cyan, 1.5, true))
  collarTopRing.rotation.x = Math.PI / 2; collarTopRing.position.y = 0.47
  machine.add(collarTopRing)
  const collarLowRing = new THREE.Mesh(new THREE.TorusGeometry(0.448, 0.005, 8, 120), NEON.violet)
  collarLowRing.rotation.x = Math.PI / 2; collarLowRing.position.y = 0.40
  machine.add(collarLowRing)

  const innerFloor = new THREE.Mesh(new THREE.CircleGeometry(0.39, 64), M.deep)
  innerFloor.rotation.x = -Math.PI / 2
  innerFloor.position.y = 0.473
  innerFloor.receiveShadow = true
  machine.add(innerFloor)
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.004, 8, 120), NEON.cyanDim)
  innerRing.rotation.x = Math.PI / 2; innerRing.position.y = 0.477
  machine.add(innerRing)

  const chamberPts = [new THREE.Vector2(0.40, 0.47), new THREE.Vector2(0.40, 1.03), new THREE.Vector2(0.39, 1.045)]
  const chamberGlass = new THREE.Mesh(new THREE.LatheGeometry(chamberPts, 80), M.glass)
  chamberGlass.renderOrder = 6
  machine.add(chamberGlass)

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.425, 0.425, 0.05, 64), M.lilac)
  lid.position.y = 1.07
  lid.castShadow = true
  machine.add(lid)
  const lidRim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.017, 10, 120), M.lilac)
  lidRim.rotation.x = Math.PI / 2; lidRim.position.y = 1.048
  machine.add(lidRim)
  const lidGlow = new THREE.Mesh(new THREE.TorusGeometry(0.398, 0.007, 8, 120), neonMat(C.cyan, 1.35, true))
  lidGlow.rotation.x = Math.PI / 2; lidGlow.position.y = 1.052
  machine.add(lidGlow)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.03, 0.045), M.lilac)
    bolt.position.set(Math.sin(a) * 0.36, 1.108, Math.cos(a) * 0.36)
    bolt.rotation.y = a
    machine.add(bolt)
  }

  /* porthole ring: 深色金属环 + 管道内沿圆周线性流动的光 */
  const porthole = new THREE.Group()
  porthole.position.set(0, 0.72, 0.42)
  machine.add(porthole)

  const phMain = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.03, 16, 110), M.hull)
  porthole.add(phMain)
  const phBevel = new THREE.Mesh(
    new THREE.TorusGeometry(0.252, 0.008, 10, 110),
    new THREE.MeshStandardMaterial({ color: 0x7a82f0, metalness: 0.8, roughness: 0.25, envMapIntensity: 1.2 })
  )
  phBevel.position.z = 0.008
  porthole.add(phBevel)

  // 管道凹槽（暗底 + 微弱底光）
  const phChannel = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.0135, 10, 120), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x0b2862) }))
  phChannel.position.z = 0.029
  porthole.add(phChannel)
  const phGlowBase = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.0065, 8, 120), neonMat(C.cyan, 0.5))
  phGlowBase.position.z = 0.036
  porthole.add(phGlowBase)

  // 沿管道流动的彗星光段：亮头 + 三段渐隐拖尾，整体绕 Z 轴匀速旋转
  const flowGroup = new THREE.Group()
  flowGroup.position.z = 0.037
  porthole.add(flowGroup)
  ;(function buildFlow() {
    const R = 0.23
    const comets = 5
    const tails = [
      { arc: 0.34, tube: 0.008, mult: 1.0, color: 0x5fd0ff, opacity: 0.55 },
      { arc: 0.22, tube: 0.0098, mult: 1.5, color: 0x8fe4ff, opacity: 0.82 },
      { arc: 0.12, tube: 0.0115, mult: 2.5, color: 0xe6fdff, opacity: 1 }
    ]
    for (let i = 0; i < comets; i++) {
      const baseAngle = (i / comets) * Math.PI * 2
      for (const t of tails) {
        const geo = new THREE.TorusGeometry(R, t.tube, 8, 14, t.arc)
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(t.color).multiplyScalar(t.mult),
          transparent: true, opacity: t.opacity, blending: THREE.AdditiveBlending, depthWrite: false
        })
        const m = new THREE.Mesh(geo, mat)
        m.rotation.z = baseAngle
        flowGroup.add(m)
      }
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.0145, 12, 10), neonMat(C.white, 2.8))
      head.position.set(Math.cos(baseAngle) * R, Math.sin(baseAngle) * R, 0.002)
      flowGroup.add(head)
    }
  })()

  // 外圈刻度小灯 + 四角卡扣
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0065, 8, 8),
      i % 4 === 0 ? neonMat(C.white, 1.2) : neonMat(C.cyan, 0.9)
    )
    dot.position.set(Math.cos(a) * 0.285, Math.sin(a) * 0.285, -0.002)
    porthole.add(dot)
  }
  for (const a of [Math.PI / 4, Math.PI * 3 / 4, Math.PI * 5 / 4, Math.PI * 7 / 4]) {
    const clampMesh = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.034, 0.056), M.lilac)
    clampMesh.position.set(Math.cos(a) * 0.285, Math.sin(a) * 0.285, 0.004)
    clampMesh.rotation.z = a
    porthole.add(clampMesh)
  }

  /* marquee sign */
  function roundedRectShape(w, h, r) {
    const s = new THREE.Shape()
    const x = -w / 2, y = -h / 2
    s.moveTo(x + r, y)
    s.lineTo(x + w - r, y)
    s.quadraticCurveTo(x + w, y, x + w, y + r)
    s.lineTo(x + w, y + h - r)
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
    s.lineTo(x + r, y + h)
    s.quadraticCurveTo(x, y + h, x, y + h - r)
    s.lineTo(x, y + r)
    s.quadraticCurveTo(x, y, x + r, y)
    return s
  }
  function makeSignTexture() {
    const c = document.createElement('canvas')
    c.width = 1024; c.height = 256
    const g = c.getContext('2d')
    const bg = g.createLinearGradient(0, 0, 0, 256)
    bg.addColorStop(0, '#3348c8')
    bg.addColorStop(0.5, '#1c2a8a')
    bg.addColorStop(1, '#101a5e')
    g.fillStyle = bg
    g.beginPath()
    const r = 48
    g.moveTo(r, 0); g.lineTo(1024 - r, 0); g.quadraticCurveTo(1024, 0, 1024, r)
    g.lineTo(1024, 256 - r); g.quadraticCurveTo(1024, 256, 1024 - r, 256)
    g.lineTo(r, 256); g.quadraticCurveTo(0, 256, 0, 256 - r)
    g.lineTo(0, r); g.quadraticCurveTo(0, 0, r, 0)
    g.closePath()
    g.fill()
    g.strokeStyle = '#c8ecff'
    g.lineWidth = 12
    g.shadowColor = '#7fdcff'
    g.shadowBlur = 30
    g.stroke()
    g.shadowBlur = 0

    const tg = g.createLinearGradient(0, 30, 0, 226)
    tg.addColorStop(0, '#ffffff')
    tg.addColorStop(0.45, '#c8f4ff')
    tg.addColorStop(1, '#5fa8ff')
    g.fillStyle = tg
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = '800 176px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
    g.shadowColor = '#66d4ff'
    g.shadowBlur = 44
    g.fillText('抽大奖', 512, 134)
    g.shadowBlur = 0
    g.fillStyle = 'rgba(210, 240, 255, 0.9)'
    for (const sx of [64, 960]) {
      g.beginPath(); g.arc(sx, 128, 10, 0, Math.PI * 2); g.fill()
    }
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = renderer.capabilities.getMaxAnisotropy()
    return t
  }

  const signGroup = new THREE.Group()
  machine.add(signGroup)
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.05, 16), M.lilac)
    post.position.set(sx * 0.21, 1.12, 0)
    signGroup.add(post)
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.055), M.lilac)
    bracket.position.set(sx * 0.375, 1.25, -0.005)
    signGroup.add(bracket)
  }
  const signFrame = new THREE.Mesh(
    new THREE.ExtrudeGeometry(roundedRectShape(0.68, 0.22, 0.09), { depth: 0.06, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2, curveSegments: 14 }),
    M.lilac
  )
  signFrame.position.set(0, 1.25, -0.03)
  signFrame.castShadow = true
  signGroup.add(signFrame)
  const signScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.17),
    new THREE.MeshBasicMaterial({ map: makeSignTexture(), color: new THREE.Color(0xffffff).multiplyScalar(1.15) })
  )
  signScreen.position.set(0, 1.25, 0.042)
  signGroup.add(signScreen)
  const rearSign = signScreen.clone()
  rearSign.rotation.y = Math.PI
  rearSign.position.z = -0.042
  signGroup.add(rearSign)

  /* crank: swings forward/back around the horizontal X axis */
  const crankMount = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.14, 20).rotateZ(Math.PI / 2), M.hull2)
  crankMount.position.set(-0.43, 0.72, 0.10)
  machine.add(crankMount)

  const crank = new THREE.Group()
  crank.position.set(-0.48, 0.72, 0.10)
  machine.add(crank)

  const crankHub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 28).rotateZ(Math.PI / 2), M.hull2)
  crank.add(crankHub)
  const crankHubRing = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.006, 8, 48).rotateY(Math.PI / 2), neonMat(C.cyan, 1.5, true))
  crankHubRing.position.x = -0.033
  crank.add(crankHubRing)
  const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.034), M.lilac)
  crankArm.position.set(0, 0.08, 0)
  crankArm.castShadow = true
  crank.add(crankArm)
  const crankStripe = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.115, 0.01), NEON.cyanDim)
  crankStripe.position.set(0.024, 0.08, 0)
  crank.add(crankStripe)
  const crankKnob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 24, 18), M.knob)
  crankKnob.position.set(0, 0.16, 0)
  crankKnob.castShadow = true
  crank.add(crankKnob)

  const crankHits = []
  crank.traverse(o => { if (o.isMesh) crankHits.push(o) })

  /* 扭蛋机右后方的装饰花朵（半掩在玻璃仓后，圆润花瓣） */
  const starGroup = new THREE.Group()
  starGroup.position.set(0.44, 0.70, -0.06)
  starGroup.rotation.set(0.10, 0.30, 0.16)
  scene.add(starGroup)
  ;(function buildFlower() {
    const petalGeo = new THREE.SphereGeometry(1, 18, 12)
    const outerCols = [0xffe6f2, 0xf3e6ff, 0xffffff, 0xe6ecff, 0xffd6e8]
    const innerCols = [0xfff6fb, 0xffe0ee, 0xf0e4ff]
    const outerMats = outerCols.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.05, emissive: c, emissiveIntensity: 0.22, envMapIntensity: 0.45 }))
    const innerMats = innerCols.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.05, emissive: c, emissiveIntensity: 0.3, envMapIntensity: 0.45 }))
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2
      const m = new THREE.Mesh(petalGeo, outerMats[i % outerMats.length])
      m.scale.set(0.072, 0.21, 0.034)
      m.position.set(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0)
      m.rotation.z = a - Math.PI / 2
      m.rotation.x = (i % 2 ? 1 : -1) * 0.16
      starGroup.add(m)
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8
      const m = new THREE.Mesh(petalGeo, innerMats[i % innerMats.length])
      m.scale.set(0.056, 0.145, 0.03)
      m.position.set(Math.cos(a) * 0.12, Math.sin(a) * 0.12, 0.03)
      m.rotation.z = a - Math.PI / 2
      m.rotation.x = 0.12
      starGroup.add(m)
    }
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.075, 18, 14), new THREE.MeshStandardMaterial({ color: 0xfff8ff, roughness: 0.4, emissive: 0xffe8f4, emissiveIntensity: 0.4 }))
    core.position.z = 0.05
    starGroup.add(core)
  })()

  /* ---------- capsules ---------- */
  const CAP_R = 0.079
  const CH_R = 0.40
  const FLOOR_Y = 0.47
  const CEIL_Y = 1.0
  const R_CENTER = CH_R - CAP_R
  const MIN_Y = FLOOR_Y + CAP_R
  const CAP_COUNT = 48

  const capGeoTop = new THREE.SphereGeometry(CAP_R, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2)
  const capGeoBottom = new THREE.SphereGeometry(CAP_R, 28, 18, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
  const rimGeo = new THREE.TorusGeometry(CAP_R * 0.99, CAP_R * 0.08, 10, 36)
  rimGeo.rotateX(Math.PI / 2)
  const rimMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.55 })
  const capColors = [0xff8fb8, 0xb08cff, 0xd9c7ff, 0x9a7cf0, 0xff9ec4, 0xc2b0ff]
  const WHITE = new THREE.Color(0xffffff)

  const capsules = []

  function createCapsule(i) {
    const hex = capColors[i % capColors.length]
    const base = new THREE.Color(hex)
    const group = new THREE.Group()

    const topMat = new THREE.MeshPhysicalMaterial({
      color: base, roughness: 0.22, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.6
    })
    const bottomMat = new THREE.MeshPhysicalMaterial({
      color: base.clone().lerp(WHITE, 0.18), roughness: 0.22, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.6
    })
    const bottom = new THREE.Mesh(capGeoBottom, bottomMat)
    bottom.castShadow = true
    const rim = new THREE.Mesh(rimGeo, rimMat)
    rim.castShadow = true

    const topPivot = new THREE.Group()
    topPivot.position.set(CAP_R, 0, 0)
    const top = new THREE.Mesh(capGeoTop, topMat)
    top.castShadow = true
    top.position.set(-CAP_R, 0, 0)
    topPivot.add(top)

    group.add(bottom, rim, topPivot)
    return {
      group, topPivot, hex, base,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), ang: new THREE.Vector3(),
      quat: new THREE.Quaternion(), active: true
    }
  }

  for (let i = 0; i < CAP_COUNT; i++) {
    const c = createCapsule(i)
    const a = Math.random() * Math.PI * 2
    const rr = Math.sqrt(Math.random()) * (R_CENTER - 0.04)
    c.pos.set(Math.cos(a) * rr, 0.58 + Math.random() * 0.32, Math.sin(a) * rr)
    c.quat.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6))
    machine.add(c.group)
    capsules.push(c)
  }

  const _dq = new THREE.Quaternion()
  const _ax = new THREE.Vector3()

  function substep(h) {
    const G = -5.8
    const R = R_CENTER

    for (const c of capsules) {
      if (!c.active) continue
      c.vel.y += G * h
      c.vel.multiplyScalar(Math.max(0, 1 - 0.25 * h))
      c.pos.addScaledVector(c.vel, h)

      const rad = Math.hypot(c.pos.x, c.pos.z)
      if (rad > R) {
        const nx = c.pos.x / rad, nz = c.pos.z / rad
        c.pos.x = nx * R; c.pos.z = nz * R
        const vn = c.vel.x * nx + c.vel.z * nz
        if (vn > 0) { c.vel.x -= nx * vn * 1.25; c.vel.z -= nz * vn * 1.25 }
        c.ang.x += nz * vn * 4; c.ang.z -= nx * vn * 4
      }

      if (c.pos.y < MIN_Y) {
        c.pos.y = MIN_Y
        if (c.vel.y < 0) c.vel.y = -c.vel.y * 0.26
        c.vel.x *= 0.985; c.vel.z *= 0.985
      }

      if (c.pos.y > CEIL_Y) {
        c.pos.y = CEIL_Y
        if (c.vel.y > 0) c.vel.y = -c.vel.y * 0.26
      }

      c.ang.multiplyScalar(Math.max(0, 1 - 1.2 * h))
      const w = c.ang.length()
      if (w > 1e-4) {
        _ax.copy(c.ang).multiplyScalar(1 / w)
        _dq.setFromAxisAngle(_ax, w * h)
        c.quat.premultiply(_dq).normalize()
      }
    }

    const D = CAP_R * 2
    for (let i = 0; i < capsules.length; i++) {
      const a = capsules[i]
      if (!a.active) continue
      for (let j = i + 1; j < capsules.length; j++) {
        const b = capsules[j]
        if (!b.active) continue
        const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 >= D * D || d2 < 1e-10) continue
        const d = Math.sqrt(d2)
        const nx = dx / d, ny = dy / d, nz = dz / d
        const overlap = (D - d) * 0.5
        a.pos.x -= nx * overlap; a.pos.y -= ny * overlap; a.pos.z -= nz * overlap
        b.pos.x += nx * overlap; b.pos.y += ny * overlap; b.pos.z += nz * overlap
        const rvx = b.vel.x - a.vel.x, rvy = b.vel.y - a.vel.y, rvz = b.vel.z - a.vel.z
        const vn = rvx * nx + rvy * ny + rvz * nz
        if (vn < 0) {
          const imp = -(1 + 0.2) * vn * 0.5
          a.vel.x -= nx * imp; a.vel.y -= ny * imp; a.vel.z -= nz * imp
          b.vel.x += nx * imp; b.vel.y += ny * imp; b.vel.z += nz * imp
        }
      }
    }
  }

  for (let i = 0; i < 280; i++) substep(1 / 90)
  for (const c of capsules) {
    c.vel.set(0, 0, 0)
    c.ang.set(0, 0, 0)
    c.group.position.copy(c.pos)
    c.group.quaternion.copy(c.quat)
  }

  let physAcc = 0
  const PHYS_H = 1 / 90

  function stepPhysics(dt) {
    if (phase === 'cranking') {
      const p = clamp(phaseT / CRANK_T, 0, 1)
      const s = Math.pow(Math.sin(Math.PI * p), 0.75)
      for (const c of capsules) {
        if (!c.active) continue
        const r = Math.hypot(c.pos.x, c.pos.z) || 1
        const tx = -c.pos.z / r, tz = c.pos.x / r
        const k = 2.1 * s * dt
        c.vel.x += tx * k + (Math.random() - 0.5) * 0.9 * s * dt
        c.vel.z += tz * k + (Math.random() - 0.5) * 0.9 * s * dt
        c.vel.y += (Math.random() - 0.1) * 1.7 * s * dt
        c.ang.x += (Math.random() - 0.5) * 7 * s * dt
        c.ang.y += (Math.random() - 0.5) * 7 * s * dt
        c.ang.z += (Math.random() - 0.5) * 7 * s * dt
      }
    }
    physAcc += dt
    let n = 0
    while (physAcc >= PHYS_H && n < 4) { substep(PHYS_H); physAcc -= PHYS_H; n++ }
    if (n === 4) physAcc = 0
    for (const c of capsules) {
      if (!c.active) continue
      c.group.position.copy(c.pos)
      c.group.quaternion.copy(c.quat)
    }
  }

  /* ---------- dust / confetti / pulses ---------- */
  const dustCount = 200
  const dustPos = new Float32Array(dustCount * 3)
  const dustBase = []
  for (let i = 0; i < dustCount; i++) {
    const x = (Math.random() - 0.5) * 5.6
    const y = 0.1 + Math.random() * 2.8
    const z = -2.2 + Math.random() * 4.0
    dustPos[i * 3] = x; dustPos[i * 3 + 1] = y; dustPos[i * 3 + 2] = z
    dustBase.push({ x, sp: 0.015 + Math.random() * 0.03, ph: Math.random() * 6.28 })
  }
  const dustGeo = new THREE.BufferGeometry()
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3))
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xcfd8ff, size: 0.015, transparent: true, opacity: 0.6,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
  }))
  scene.add(dust)

  function updateDust(dt) {
    const arr = dustGeo.attributes.position.array
    for (let i = 0; i < dustCount; i++) {
      const b = dustBase[i]
      let y = arr[i * 3 + 1] + b.sp * dt
      if (y > 2.9) y = 0.05
      arr[i * 3 + 1] = y
      arr[i * 3] = b.x + Math.sin(elapsed * 0.4 + b.ph) * 0.07
    }
    dustGeo.attributes.position.needsUpdate = true
  }

  const confetti = []
  const confGeo = new THREE.PlaneGeometry(0.024, 0.012)
  const confMats = capColors.slice(0, 5).map(c => new THREE.MeshBasicMaterial({
    color: new THREE.Color(c).multiplyScalar(1.4), side: THREE.DoubleSide, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false
  }))

  function burstConfetti(origin, count) {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(confGeo, confMats[i % confMats.length])
      m.layers.enable(1)
      m.position.copy(origin).add(new THREE.Vector3((Math.random() - 0.5) * 0.05, 0.02, (Math.random() - 0.5) * 0.05))
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
      scene.add(m)
      const a = Math.random() * Math.PI * 2
      const sp = 0.5 + Math.random() * 0.9
      confetti.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * sp * 0.7, 1.1 + Math.random() * 1.2, Math.sin(a) * sp * 0.6 + 0.25),
        rot: new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10),
        life: 1.5 + Math.random() * 0.4,
        age: 0
      })
    }
  }

  function updateConfetti(dt) {
    for (let i = confetti.length - 1; i >= 0; i--) {
      const p = confetti[i]
      p.age += dt
      p.vel.y -= 2.6 * dt
      p.vel.multiplyScalar(Math.max(0, 1 - 0.9 * dt))
      p.mesh.position.addScaledVector(p.vel, dt)
      p.mesh.rotation.x += p.rot.x * dt
      p.mesh.rotation.y += p.rot.y * dt
      p.mesh.rotation.z += p.rot.z * dt
      const k = 1 - p.age / p.life
      if (k <= 0) {
        scene.remove(p.mesh)
        confetti.splice(i, 1)
        continue
      }
      p.mesh.scale.setScalar(Math.min(1, k * 2.2))
    }
  }

  let pulses = []
  function clearPulses() {
    for (const m of pulses) {
      scene.remove(m)
      m.geometry.dispose()
      m.material.dispose()
    }
    pulses = []
  }

  /* ---------- data helpers ---------- */
  function curPrize() {
    return state.prizes[state.currentPrizeIndex] || state.prizes[0]
  }

  /* ---------- result popup ---------- */
  function triggerGlitch(showFn) {
    document.body.classList.remove('glitching')
    void document.body.offsetWidth
    document.body.classList.add('glitching')
    clearTimeout(glitchTimerA)
    clearTimeout(glitchTimerB)
    glitchTimerA = setTimeout(showFn, 190)
    glitchTimerB = setTimeout(() => document.body.classList.remove('glitching'), 540)
  }

  function hideResultState() {
    state.popupVisible = false
    state.popup = null
  }

  /* ---------- flow ---------- */

  function slotPositions(n) {
    const out = []
    if (n === 1) {
      out.push(new THREE.Vector3(0, 0.42, 0.86))
      return out
    }
    const sp = 0.17
    if (n <= 5) {
      for (let i = 0; i < n; i++) out.push(new THREE.Vector3((i - (n - 1) / 2) * sp, 0.52, 0.88))
      return out
    }
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 5), col = i % 5
      out.push(new THREE.Vector3((col - 2) * sp, row === 0 ? 0.68 : 0.42, row === 0 ? 0.84 : 0.92))
    }
    return out
  }

  function makeDropCurve(p0, slot, multi) {
    const pts = [
      p0,
      new THREE.Vector3(p0.x * 0.3, Math.max(p0.y, 0.84) + 0.03, 0.10),
      new THREE.Vector3(0.01, 0.72, 0.16),
      new THREE.Vector3(0, 0.60, 0.30),
      new THREE.Vector3(0, 0.44, 0.34),
      new THREE.Vector3(0, 0.36, 0.56)
    ]
    if (multi) {
      pts.push(new THREE.Vector3(slot.x * 0.5, Math.max(slot.y - 0.05, 0.36), 0.72))
      pts.push(slot.clone())
    } else {
      pts.push(new THREE.Vector3(0, 0.38, 0.72))
      pts.push(slot.clone())
    }
    return new THREE.CatmullRomCurve3(pts, false, 'centripetal')
  }

  function returnBatchToChamber() {
    clearPulses()
    for (let i = 0; i < batch.length; i++) {
      const c = batch[i].c
      c.topPivot.rotation.z = 0
      c.group.rotation.set(0, 0, 0)
      c.group.scale.setScalar(1)
      const a = Math.random() * Math.PI * 2
      const rr = Math.sqrt(Math.random()) * (R_CENTER - 0.07)
      c.pos.set(Math.cos(a) * rr, 0.88 + i * 0.014 + Math.random() * 0.04, Math.sin(a) * rr)
      c.vel.set((Math.random() - 0.5) * 0.3, -0.15, (Math.random() - 0.5) * 0.3)
      c.ang.set(Math.random() * 2, Math.random() * 2, Math.random() * 2)
      c.quat.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6))
      c.group.position.copy(c.pos)
      c.group.quaternion.copy(c.quat)
      c.group.traverse(part => part.layers.disable(1))
      c.active = true
    }
    batch = []
    glow.intensity = 0
    machine.position.set(0, 0, 0)
    machine.rotation.z = 0
    crank.rotation.x = 0
    setEnergy(1)
  }

  /**
   * 提交本轮结果：交给 bridge 写入 pinia store（中奖人员、奖项进度、自动推进下一奖项）
   */
  function saveData() {
    const winners = pendingWinners.slice()
    pendingWinners = []
    state.currentTake = 0
    if (winners.length > 0) {
      try {
        bridge.commitRound(winners, roundPrize)
      } catch (err) {
        console.error('[gashapon] 保存中奖结果失败：', err)
      }
    }
    return Promise.resolve()
  }

  function exportExcel() {
    try {
      bridge.exportResults()
    } catch (err) {
      console.error('[gashapon] 导出结果失败：', err)
    }
  }

  function startDraw() {
    if (!state.ready) return
    if (phase !== 'idle' && phase !== 'revealed') return
    if (phase === 'revealed') setPhase('idle')

    // 上一轮结果尚未提交则先提交（推进奖项）
    if (pendingWinners.length) saveData()

    hideResultState()
    returnBatchToChamber()

    const pick = bridge.pickWinners()
    if (!pick || !pick.winners || !pick.winners.length) {
      // 没有可抽的奖项 / 人员：回到待机状态，主按钮恢复为「开始抽奖」
      roundWinners = []
      state.roundWinners = []
      state.currentTake = 0
      state.isLotting = false
      state.spinning = false
      return
    }
    const winners = pick.winners
    const prize = pick.prize

    pendingWinners = winners.slice()
    roundWinners = winners.slice()
    roundPrize = { ...prize }
    batchSize = winners.length
    state.roundWinners = winners.slice()
    state.currentTake = batchSize

    phaseT = 0
    cardShown = false
    setPhase('cranking')
    state.isLotting = true
    state.spinning = true
  }

  function reLottery() {
    if (phase !== 'idle' && phase !== 'revealed') {
      pushQipao('正在抽奖，抽慢一点点～～')
      return
    }
    if (!pendingWinners.length) {
      pushQipao('当前还没有抽奖，无法重新抽取喔~~')
      return
    }
    pushQipao('重新抽取[' + ((roundPrize && (roundPrize.text || roundPrize.name)) || '') + ']，做好准备')
    pendingWinners = []
    state.currentTake = 0
    state.roundWinners = []
    roundWinners = []
    state.popup = null
    state.popupVisible = false
    if (phase === 'revealed') setPhase('idle')
    startDraw()
  }

  function saveAndExport() {
    if (phase !== 'idle' && phase !== 'revealed') {
      pushQipao('正在抽奖，抽慢一点点～～')
      return
    }
    saveData()
      .then(() => {
        if (phase === 'revealed') {
          setPhase('idle')
          state.spinning = false
          state.isLotting = false
        }
        state.popup = null
        state.popupVisible = false
        state.roundWinners = []
        roundWinners = []
        returnBatchToChamber()
        exportExcel()
        pushQipao('数据已保存到EXCEL中。')
      })
      .catch(() => {})
  }

  function reset() {
    if (phase === 'cranking' || phase === 'dropping' || phase === 'opening') {
      pushQipao('正在抽奖，抽慢一点点～～')
      return
    }
    const doReset = window.confirm('是否确认重置数据，重置后，当前已抽的奖项全部清空？')
    if (!doReset) return
    pushQipao('重置所有数据，重新抽奖')
    pendingWinners = []
    roundWinners = []
    state.roundWinners = []
    state.popup = null
    state.popupVisible = false
    state.currentTake = 0
    state.isLotting = false
    state.spinning = false
    try {
      bridge.resetAll()
    } catch (err) {
      console.error('[gashapon] 重置数据失败：', err)
    }
    returnBatchToChamber()
    setPhase('idle')
  }

  function closePopup() {
    state.popupVisible = false
    if (phase === 'revealed') {
      setPhase('idle')
      state.spinning = false
      state.isLotting = false
    }
  }

  function beginDrop() {
    const n = batchSize
    const pool = capsules.filter(c => c.active)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t
    }
    const slots = slotPositions(n)
    batch = []
    for (let i = 0; i < n && i < pool.length; i++) {
      batch.push({
        c: pool[i],
        slot: slots[i],
        delay: n === 1 ? 0 : i * DROP_STAGGER,
        duration: n === 1 ? DROP_SINGLE : DROP_FLIGHT,
        curve: null,
        launched: false,
        burst: false
      })
    }
    cardShown = false
    phaseT = 0
    setPhase('dropping')
  }

  function beginOpen() {
    clearPulses()
    const multi = batch.length > 1
    const ringR = multi ? 0.058 : 0.072
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]
      const c = item.c
      c.group.position.copy(item.slot)
      c.group.scale.setScalar(1)
      c.topPivot.rotation.z = 0
      if (multi) c.group.rotation.set(0, (i % 3 - 1) * 0.3, 0)
      else c.group.rotation.set(0, 0.5, 0.06)

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(ringR, ringR * 1.16, 56),
        new THREE.MeshBasicMaterial({
          color: c.base.clone().lerp(WHITE, 0.3).multiplyScalar(1.5), transparent: true, opacity: 0,
          side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
        })
      )
      ring.position.copy(item.slot)
      ring.position.y += 0.002
      if (!multi) ring.rotation.x = -Math.PI / 2
      ring.layers.enable(1)
      ring.visible = false
      scene.add(ring)
      pulses.push(ring)
    }
    glow.position.set(0, multi ? 0.56 : 0.42, multi ? 0.88 : 0.86)
    glow.color.copy(batch[0].c.base).lerp(WHITE, 0.45)
    phaseT = 0
    setPhase('opening')
  }

  function updateMachine(dt) {
    const n = batch.length || 1
    const totalOpen = (n - 1) * OPEN_STAGGER + OPEN_T

    if (phase === 'cranking') {
      const p = clamp(phaseT / CRANK_T, 0, 1)
      crank.rotation.x = easeInOutCubic(p) * Math.PI * 4
      const swell = Math.sin(Math.PI * p)
      machine.position.x = Math.sin(phaseT * 47) * 0.0018 * swell
      machine.position.y = Math.sin(phaseT * 39 + 1) * 0.0012 * swell
      machine.rotation.z = Math.sin(phaseT * 31) * 0.0024 * swell
      setEnergy(1 + 0.45 * swell + 0.3 * Math.sin(phaseT * 16) * swell)
      if (p >= 1) {
        machine.position.set(0, 0, 0)
        machine.rotation.z = 0
        setEnergy(1)
        beginDrop()
      }
    } else if (phase === 'dropping') {
      const multi = batch.length > 1
      let allDone = true
      for (const item of batch) {
        if (!item.launched) {
          if (phaseT >= item.delay) {
            item.launched = true
            item.c.active = false
            item.c.group.traverse(part => part.layers.enable(1))
            item.curve = makeDropCurve(item.c.pos.clone(), item.slot, multi)
          } else {
            allDone = false
            continue
          }
        }
        const t = clamp((phaseT - item.delay) / item.duration, 0, 1)
        const e = easeInOutCubic(t)
        const c = item.c
        c.group.position.copy(item.curve.getPointAt(e))
        const st = phaseT - item.delay
        if (multi) c.group.rotation.set(Math.sin(st * 5.2) * 0.5, st * 4.2, Math.sin(st * 4.1) * 0.3)
        else c.group.rotation.set(Math.sin(phaseT * 6.5) * 0.35, phaseT * 3.2, Math.sin(phaseT * 4.8) * 0.25)
        c.group.scale.setScalar(1 + 0.05 * Math.sin(Math.PI * t))
        if (t < 1) allDone = false
      }
      if (allDone) beginOpen()
    } else if (phase === 'opening') {
      const prog = clamp(phaseT / totalOpen, 0, 1)
      const multi = batch.length > 1
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i]
        const lp = clamp((phaseT - i * OPEN_STAGGER) / OPEN_T, 0, 1)
        const open = easeOutCubic(Math.min(lp / 0.62, 1))
        item.c.topPivot.rotation.z = -2.05 * open
        if (multi) {
          item.c.group.position.copy(item.slot)
          item.c.group.position.y += Math.sin(elapsed * 2 + i * 0.8) * 0.007 * open
        }
        const k = clamp((lp - 0.04) / 0.55, 0, 1)
        const ring = pulses[i]
        if (ring) {
          ring.visible = k > 0 && k < 1
          if (ring.visible) {
            ring.scale.setScalar(1 + k * (multi ? 3.0 : 4.2))
            ring.material.opacity = (1 - k) * 0.9
          }
        }
        if (!item.burst && lp > 0.16) {
          item.burst = true
          burstConfetti(new THREE.Vector3(item.slot.x, item.slot.y + 0.05, item.slot.z), multi ? 18 : 70)
        }
      }
      glow.intensity = 2.4 * Math.sin(Math.PI * Math.min(prog / 0.85, 1)) + 0.4 * prog

      if (!cardShown && phaseT >= (n - 1) * OPEN_STAGGER + OPEN_T * 0.34) {
        cardShown = true
        triggerGlitch(() => {
          state.popup = { prize: roundPrize, winners: roundWinners.slice() }
          state.popupVisible = true
        })
      }
      if (phaseT >= totalOpen) {
        phaseT = 0
        glow.intensity = 1.0
        state.isLotting = false
        state.spinning = false
        setPhase('revealed')
      }
    } else if (phase === 'revealed') {
      glow.intensity = 1.0
      if (batch.length > 1) {
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i]
          item.c.group.position.copy(item.slot)
          item.c.group.position.y += Math.sin(elapsed * 2 + i * 0.8) * 0.007
        }
      }
    }
  }

  /* ---------- camera & input ---------- */
  function updateCamera(dt) {
    const targetPush = (phase === 'cranking' || phase === 'dropping') ? 0.12 : 0
    camPush += (targetPush - camPush) * Math.min(1, dt * 4)
    const az = cam.az + Math.sin(elapsed * 0.3) * 0.006
    const pol = cam.pol
    const d = cam.dist - camPush
    const sp = Math.sin(pol) * d
    camera.position.set(
      cam.target.x + Math.sin(az) * sp,
      cam.target.y + Math.cos(pol) * d,
      cam.target.z + Math.cos(az) * sp
    )
    camera.lookAt(cam.target)
  }

  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let dragging = false
  let moved = false
  let px = 0, py = 0
  let az0 = 0, pol0 = 0

  function hitCrank(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    const x = (clientX - rect.left) / rect.width
    const y = (clientY - rect.top) / rect.height
    if (!orbitView && !video.error) return x > 0.32 && x < 0.37 && y > 0.4 && y < 0.54
    ndc.x = x * 2 - 1
    ndc.y = 1 - y * 2
    raycaster.setFromCamera(ndc, camera)
    return raycaster.intersectObjects(crankHits, false).length > 0
  }

  function onPointerDown(e) {
    dragging = true
    moved = false
    px = e.clientX; py = e.clientY
    az0 = cam.az; pol0 = cam.pol
    try { canvas.setPointerCapture(e.pointerId) } catch (err) { /* ignore */ }
    canvas.style.cursor = 'grabbing'
  }
  function onPointerMove(e) {
    if (dragging) {
      const dx = e.clientX - px, dy = e.clientY - py
      if (Math.abs(dx) + Math.abs(dy) > 5) moved = true
      if (moved) orbitView = true
      // 横向拖动半个舞台宽度转一周，跨过正面时连续旋转。
      cam.az = az0 - dx / container.clientWidth * Math.PI * 4
      cam.pol = clamp(pol0 - dy * 0.004, 1.08, 1.46)
    } else {
      canvas.style.cursor = hitCrank(e.clientX, e.clientY) ? 'pointer' : 'grab'
    }
  }
  function onPointerUp(e) {
    dragging = false
    canvas.style.cursor = 'grab'
    if (!moved && phase === 'idle' && state.ready && hitCrank(e.clientX, e.clientY)) startDraw()
  }
  function onPointerCancel() {
    dragging = false
    canvas.style.cursor = 'grab'
  }
  function onWheel(e) {
    e.preventDefault()
    orbitView = true
    cam.dist = clamp(cam.dist + e.deltaY * 0.001, 3.4, 5.4)
  }
  function resetView() {
    orbitView = false
    Object.assign(cam, { az: 0, pol: 1.45, dist: 4.05 })
  }
  canvas.addEventListener('dblclick', resetView)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  function onResize() {
    camera.aspect = container.clientWidth / container.clientHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(DPR)
    renderer.setSize(container.clientWidth, container.clientHeight)
    composer.setPixelRatio(DPR)
    composer.setSize(container.clientWidth, container.clientHeight)
  }
  window.addEventListener('resize', onResize)

  /* ---------- main loop ---------- */
  // 第 1 层只叠加出球、开球和礼花。拖动或缩放时切回完整 3D 场景。
  scene.traverse(part => {
    if (part.isLight) part.layers.enable(1)
  })
  const clock = new THREE.Clock()
  let rafId = 0
  let disposed = false
  const proj = new THREE.Vector3()
  const hintWorld = new THREE.Vector3()

  function frame() {
    if (disposed) return
    rafId = requestAnimationFrame(frame)
    const dt = Math.min(clock.getDelta(), FAST ? 0.3 : 1 / 30)
    elapsed += dt
    phaseT += dt

    flowAngle -= dt * (phase === 'cranking' ? 3.4 : 1.7)
    flowGroup.rotation.z = flowAngle
    starGroup.rotation.z = elapsed * 0.16
    starGroup.rotation.y = 0.26 + Math.sin(elapsed * 0.4) * 0.12

    if (phase !== 'idle' || orbitView || video.error) stepPhysics(dt)
    updateMachine(dt)
    updateConfetti(dt)
    updateDust(dt)
    updateCamera(dt)

    if (!hintEl || !hintEl.isConnected) hintEl = document.getElementById('crankHint')
    if (hintEl) {
      const crankVisible = Math.sin(cam.az) < 0.55 || (!orbitView && !video.error)
      const show = crankVisible && phase === 'idle' && state.ready && !state.popupVisible
      if (show && (orbitView || video.error)) {
        crankKnob.getWorldPosition(hintWorld)
        proj.copy(hintWorld).project(camera)
        const gap = container.clientWidth * 0.025
        const offset = proj.x > 0 ? hintEl.offsetWidth + gap : -gap
        hintEl.style.left = ((proj.x * 0.5 + 0.5) * container.clientWidth + offset) + 'px'
        hintEl.style.top = ((-proj.y * 0.5 + 0.5) * container.clientHeight) + 'px'
      } else if (hintEl.hasAttribute('style')) {
        hintEl.removeAttribute('style')
      }
      hintEl.classList.toggle('show', show)
    }

    const fullScene = orbitView || !!video.error
    canvas.classList.toggle('standby', !fullScene && (phase === 'idle' || phase === 'cranking'))
    if (fullScene) {
      camera.layers.set(0)
      scene.background = backdrop
      composer.render()
    } else if (phase !== 'idle' && phase !== 'cranking') {
      camera.layers.set(1)
      scene.background = null
      renderer.render(scene, camera)
    }
  }

  async function boot() {
    // 对接 pinia store：同步奖品 / 人员 / 当前奖项，并监听后续变化
    bridge.attach()

    // 用企业标识刷新机身铭牌
    logoBand.material.map = makeLogoTexture(state.COMPANY)
    logoBand.material.needsUpdate = true

    state.ready = true
  }

  function dispose() {
    disposed = true
    cancelAnimationFrame(rafId)
    clearTimeout(glitchTimerA)
    clearTimeout(glitchTimerB)
    document.body.classList.remove('glitching')
    window.removeEventListener('resize', onResize)
    video.pause()
    logoBand.material.map?.dispose()
    backdrop.dispose()
    canvas.removeEventListener('dblclick', resetView)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerCancel)
    canvas.removeEventListener('wheel', onWheel)
    clearPulses()
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
    if (composer && composer.dispose) composer.dispose()
    renderTarget.dispose()
    renderer.dispose()
    try {
      bridge.detach()
    } catch (err) { /* ignore */ }
    state.ready = false
    state.phase = 'idle'
  }

  updateCamera(0)
  composer.render()
  frame()

  window.__lotteryStage = {
    startDraw,
    reLottery,
    reset,
    saveAndExport,
    closePopup,
    getPhase: () => phase
  }

  return {
    boot,
    dispose,
    startDraw,
    reLottery,
    reset,
    saveAndExport,
    closePopup,
    getPhase: () => phase
  }
}

/* ============================ public engine facade ============================ */

let impl = null

export const engine = {
  async boot(container) {
    if (impl) {
      impl.dispose()
      impl = null
    }
    impl = createStage(container)
    await impl.boot()
  },
  dispose() {
    if (impl) {
      impl.dispose()
      impl = null
    }
  },
  startDraw() {
    if (impl) impl.startDraw()
  },
  reLottery() {
    if (impl) impl.reLottery()
  },
  reset() {
    if (impl) impl.reset()
  },
  saveAndExport() {
    if (impl) impl.saveAndExport()
  },
  closePopup() {
    if (impl) impl.closePopup()
  },
  getPhase() {
    return impl ? impl.getPhase() : 'idle'
  }
}
