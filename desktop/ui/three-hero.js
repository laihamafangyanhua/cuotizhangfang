/* 错题账房 · 七套主题 three.js 3D 视效展台（灵动版）
 * 3D 场景住在 hero 下方的独立展台 .three-showcase 里，有自己的一栏空间，绝不覆盖/压住看板文字、卡片与按钮。
 * 每个主题自带一套「活的」细节：公转彗星与月相珠呼吸、蓝图扫描线与节点星座、唱片真自转与唱针摆动、
 * 枯山水涟漪与飘叶、野兽派弹簧积木与滚动警示条、VHS 磁带双卷轴与故障条纹、植物标本摇曳与落瓣。
 * 玩法：鼠标移动给能量、在展台里点一下有脉冲反馈；部分主题联动背景音乐；无 WebGL 静默降级。
 */
import * as THREE from './vendor/three.module.min.js';

const KEY = 'zf.3d';
const root = document.documentElement;
const showcase = document.getElementById('three-showcase');
const stage = document.getElementById('three-showcase-stage');
const canvas = document.getElementById('three-hero-canvas');
const btn3d = document.getElementById('btn-3d');
const logoWrap = document.querySelector('.brand-logo-wrap');
const logoImg = document.querySelector('.brand-logo');
const metaTheme = document.getElementById('three-showcase-theme');
const metaTitle = document.getElementById('three-showcase-title');
const metaDesc = document.getElementById('three-showcase-desc');

// 每个主题在展台里的作品名与一句说明（随主题切换同步更新）
const ART_META = {
  arcana: { name: '巫术核心', title: '月相星盘 · 黄铜轨道', desc: '28 颗会呼吸的月相金珠、沿轨巡游的彗星与悬浮月晕；月牙随呼吸轻浮，星屑与微光在四周缓慢流动。移动鼠标有景深，点一下有脉冲，播放音乐时更亮。' },
  cyanotype: { name: '蓝晒图鉴', title: '蓝图观测标本', desc: '线框多面体与顶点星座缓缓自转，一道扫描线来回扫过等距蓝图网格，三颗卫星各走各的倾角轨道；鼠标移动时线条随之变亮。' },
  vinyl: { name: '黑胶唱片封套', title: '33⅓ 转黑胶与唱针', desc: '唱片绕自身轴真正自转，中心小母牛圆标跟着转；播放音乐时转速加快、唱针缓缓落针，暂停时抬针慢转，高光弧轻轻摆动。' },
  zen: { name: '枯山水', title: '石组、涟漪与飘叶', desc: '低多边形石组轻轻呼吸、五块石头各自落影，主石外三圈涟漪缓缓扩散；薄雾横移、叶片飘落循环，砂纹随手势轻摆。' },
  brutal: { name: '新野兽派', title: '碰撞积木与滚动警示条', desc: '厚黑框积木各带深度做夸张错位，弹簧式起伏；黑黄警示条持续滚动，积木卫星环绕、白色圆环自转，点一下全体弹跳。' },
  vhs: { name: 'VHS 美学', title: '磁带双卷轴与故障重影', desc: '双卷轴差速转动（播放时加速），红蓝线框重影周期性故障抖动，彩色故障条与纵向跟踪噪声带扫过画面，播放三角呼吸闪烁。' },
  botanical: { name: '维多利亚植物', title: '玻璃钟罩里的山茶标本', desc: '玻璃钟罩里枝叶轻摇、两朵山茶缓缓开合；六十粒花粉金尘与花瓣缓缓飘落循环，钟罩高光随鼠标移动闪烁。' },
};

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
let enabled = lsGet(KEY) !== '0';
let renderer = null, scene = null, camera = null, currentTheme = '', currentScene = null;
let raf = 0, mx = 0, my = 0, tx = 0, ty = 0, clock = 0, lastTs = 0;
let energy = 0, pulse = 0, stageVisible = true;
let logoMx = 0, logoMy = 0, logoTx = 0, logoTy = 0, logoRaf = 0;
let webglOk = false;
let glowTex = null, logoTexture = null;

// ------------------------------------------------------------------ 小工具

function themeVar(name, fallback) {
  const v = getComputedStyle(root).getPropertyValue(name).trim();
  return v || fallback;
}
function toColor(str, fallback) {
  try { return new THREE.Color(str || fallback); } catch { return new THREE.Color(fallback); }
}
function palette() {
  return {
    accent: toColor(themeVar('--accent', '#c9a74e'), '#c9a74e'),
    ink: toColor(themeVar('--ink', '#f5e7cf'), '#f5e7cf'),
    bg: toColor(themeVar('--bg', '#110e1a'), '#110e1a'),
    good: toColor(themeVar('--status-success', '#7fa650'), '#7fa650'),
    muted: toColor(themeVar('--muted', '#9a8f7a'), '#9a8f7a'),
  };
}
/** 稳定伪随机：每次进同一主题，星点/尘埃分布一致，不会闪来闪去 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.26)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
/** 光晕精灵：加色混合的发光点/光斑；additive=false 时可当柔和的阴影或雾气 */
function makeSprite(color, scale, opacity, additive = true, mapOverride = null) {
  const mat = new THREE.SpriteMaterial({
    map: mapOverride || glowTex,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scale, scale, 1);
  return sp;
}
function additiveMat(color, opacity) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
}
/** 缓慢漂浮的发光尘埃：每个粒子有自己的相位，透明度整体轻轻呼吸 */
function makeFloatingDust({ count, color, size, opacity, rx, ry, z, rz = 0.4, seed = 1, additive = true }) {
  const rnd = mulberry32(seed);
  const base = new Float32Array(count * 3);
  const meta = [];
  for (let i = 0; i < count; i++) {
    base[i * 3] = (rnd() * 2 - 1) * rx;
    base[i * 3 + 1] = (rnd() * 2 - 1) * ry;
    base[i * 3 + 2] = z + (rnd() * 2 - 1) * rz;
    meta.push({
      phase: rnd() * Math.PI * 2,
      speed: 0.25 + rnd() * 0.75,
      ax: 0.04 + rnd() * 0.12,
      ay: 0.05 + rnd() * 0.16,
      az: 0.03 + rnd() * 0.08,
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
  const mat = new THREE.PointsMaterial({
    color,
    size,
    map: glowTex || null,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  const baseOpacity = opacity;
  return {
    points,
    update(t, dt, boost = 0) {
      const pos = geo.attributes.position;
      const k = 1 + boost * 0.8;
      for (let i = 0; i < count; i++) {
        const m = meta[i];
        pos.setXYZ(
          i,
          base[i * 3] + Math.sin(t * m.speed * k + m.phase) * m.ax,
          base[i * 3 + 1] + Math.sin(t * m.speed * 0.7 * k + m.phase * 1.7) * m.ay,
          base[i * 3 + 2] + Math.cos(t * m.speed * 0.55 + m.phase) * m.az
        );
      }
      pos.needsUpdate = true;
      mat.opacity = baseOpacity * (0.82 + 0.18 * Math.sin(t * 0.9 + seed));
    },
  };
}
/** 某段区间循环的 0..1 相位（用于涟漪、飘叶、故障循环） */
function loop01(v) { return v - Math.floor(v); }

// ------------------------------------------------------------------ 七套主题场景
// 每个 build 返回 { group, update(t, mouse, playing, dt) }；mouse = {x, y, energy, pulse}

function arcanaScene(p) {
  const g = new THREE.Group();
  const rnd = mulberry32(7);
  const gold = p.accent;
  const brass = new THREE.MeshStandardMaterial({ color: gold, metalness: 0.82, roughness: 0.24, transparent: true, opacity: 0.93 });
  const brassFaint = new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.42 });
  const pale = new THREE.MeshStandardMaterial({ color: p.ink, metalness: 0.15, roughness: 0.5, transparent: true, opacity: 0.95 });
  const dark = new THREE.MeshStandardMaterial({ color: p.bg, roughness: 1, transparent: true, opacity: 0.97 });

  const halo = makeSprite(gold, 4.8, 0.16, true);
  halo.position.z = -0.65;
  g.add(halo);

  // 与 2D 铜刻月盘同心的黄铜外环 / 内环 / 斜环
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.045, 14, 120), brass);
  g.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.022, 10, 120), brass);
  ring2.rotation.z = 0.4;
  g.add(ring2);
  const ring3 = new THREE.Mesh(new THREE.TorusGeometry(2.42, 0.012, 8, 120), brassFaint);
  ring3.rotation.x = 0.35;
  g.add(ring3);

  // 28 颗月相金珠：各自呼吸明暗（缩放），不是死的一圈
  const beadGeo = new THREE.SphereGeometry(0.05, 10, 10);
  const beads = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const bead = new THREE.Mesh(beadGeo, i % 7 === 0 ? pale : brass);
    bead.position.set(Math.cos(a) * 2.05, Math.sin(a) * 2.05, Math.sin(a * 2) * 0.14);
    g.add(bead);
    beads.push({ mesh: bead, phase: rnd() * Math.PI * 2 });
  }

  // 斜交星轨 + 沿轨道巡游的彗星
  const orbitGroup = new THREE.Group();
  orbitGroup.rotation.set(1.12, 0.45, 0);
  g.add(orbitGroup);
  const orbit = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.014, 8, 120), brass);
  orbitGroup.add(orbit);
  const comet = new THREE.Group();
  comet.add(new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfff4cc })));
  const cometGlow = makeSprite(gold, 0.72, 0.72, true);
  comet.add(cometGlow);
  orbitGroup.add(comet);

  // 悬浮月牙：亮球 + 暗球错位 + 月晕
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 48, 48), pale);
  moon.position.set(0, 0, 0.35);
  g.add(moon);
  const shadow = new THREE.Mesh(new THREE.SphereGeometry(0.93, 48, 48), dark);
  shadow.position.set(0.42, 0.08, 0.67);
  g.add(shadow);
  const moonGlow = makeSprite(gold, 2.7, 0.27, true);
  moonGlow.position.set(-0.15, 0, 0.08);
  g.add(moonGlow);

  // 散落星屑
  const dust = makeFloatingDust({ count: 34, color: gold, size: 0.13, opacity: 0.58, rx: 3.2, ry: 2.3, z: 0.1, rz: 0.5, seed: 11, additive: true });
  g.add(dust.points);
  const twinkles = [];
  for (let i = 0; i < 6; i++) {
    const sp = makeSprite(i % 2 ? p.ink : gold, 0.26 + rnd() * 0.22, 0.5, true);
    sp.position.set((rnd() * 2 - 1) * 3.3, (rnd() * 2 - 1) * 2.2, -0.2 - rnd() * 0.4);
    g.add(sp);
    twinkles.push({ sp, phase: rnd() * Math.PI * 2, base: sp.material.opacity });
  }

  return {
    group: g,
    update(t, m, _playing, dt) {
      ring.rotation.z = t * 0.11 + m.x * 0.18;
      ring2.rotation.z = -t * 0.075 + m.y * 0.14;
      ring3.rotation.z = t * 0.05 + m.x * 0.1;
      ring3.rotation.x = 0.35 + Math.sin(t * 0.4) * 0.08;
      const s = 1 + m.pulse * 0.055;
      ring.scale.setScalar(s);
      ring2.scale.setScalar(1 - m.pulse * 0.035);
      for (const b of beads) b.mesh.scale.setScalar(1 + 0.3 * Math.sin(t * 2.2 + b.phase));
      orbitGroup.rotation.z = t * 0.56;
      comet.position.set(Math.cos(t * 0.95) * 1.85, Math.sin(t * 0.95) * 1.85, 0.03);
      cometGlow.material.opacity = 0.62 + 0.28 * Math.sin(t * 3.1);
      moon.position.z = 0.35 + Math.sin(t * 0.85) * 0.12;
      moon.position.x = Math.sin(t * 0.4) * 0.05;
      shadow.position.z = 0.67 + Math.sin(t * 0.85) * 0.12;
      shadow.position.x = 0.42 + Math.sin(t * 0.4) * 0.05;
      moonGlow.position.z = 0.05 + Math.sin(t * 0.85) * 0.1;
      moonGlow.material.opacity = 0.22 + 0.06 * Math.sin(t * 1.2) + m.energy * 0.14 + m.pulse * 0.22;
      halo.material.opacity = 0.14 + 0.04 * Math.sin(t * 0.6) + m.pulse * 0.1;
      for (const tw of twinkles) tw.sp.material.opacity = tw.base * (0.55 + 0.45 * Math.sin(t * 2.6 + tw.phase));
      dust.update(t, dt, m.energy);
      g.rotation.x = m.y * 0.16 + Math.sin(t * 0.25) * 0.03;
      g.rotation.y = m.x * 0.2 + Math.sin(t * 0.2) * 0.04;
    },
  };
}

function cyanotypeScene(p) {
  const g = new THREE.Group();
  const blueprint = toColor('#8fd3d6', '#8fd3d6');
  const bright = toColor('#d6fbff', '#d6fbff');
  const line = new THREE.LineBasicMaterial({ color: blueprint, transparent: true, opacity: 0.72 });
  const faint = new THREE.LineBasicMaterial({ color: blueprint, transparent: true, opacity: 0.3 });

  // 等距网格底板（粗 + 细两层）
  const grid = new THREE.GridHelper(5.6, 14, blueprint, blueprint);
  grid.material.transparent = true;
  grid.material.opacity = 0.3;
  grid.material.depthWrite = false;
  grid.rotation.x = Math.PI / 2;
  grid.position.z = -0.82;
  g.add(grid);
  const fine = new THREE.GridHelper(5.6, 28, blueprint, blueprint);
  fine.material.transparent = true;
  fine.material.opacity = 0.1;
  fine.material.depthWrite = false;
  fine.rotation.x = Math.PI / 2;
  fine.position.z = -0.86;
  g.add(fine);

  // 蓝图扫描线：一道竖直亮线来回扫，带光晕
  const scanLine = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 4.7), additiveMat(bright, 0.55));
  scanLine.position.z = -0.72;
  g.add(scanLine);
  const scanGlow = makeSprite(blueprint, 1.5, 0.24, true);
  scanGlow.position.z = -0.7;
  g.add(scanGlow);

  // 悬浮多面体骨架 + 顶点星座节点 + 极淡体积感
  const icoGeo = new THREE.IcosahedronGeometry(1.35, 1);
  const icoGroup = new THREE.Group();
  const ico = new THREE.LineSegments(new THREE.EdgesGeometry(icoGeo), line);
  const nodes = new THREE.Points(icoGeo, new THREE.PointsMaterial({
    color: bright, size: 0.075, map: glowTex || null, transparent: true, opacity: 0.95,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  const volume = new THREE.Mesh(icoGeo, new THREE.MeshBasicMaterial({ color: blueprint, transparent: true, opacity: 0.055, depthWrite: false, side: THREE.DoubleSide }));
  const inner = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.72, 0)), faint);
  icoGroup.add(volume, ico, nodes, inner);
  g.add(icoGroup);

  // 制图坐标框 + 底部/左侧刻度线
  const axis = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(3.6, 3.6, 0.01)), faint);
  axis.position.z = -0.42;
  g.add(axis);
  const tickPts = [];
  for (let v = -1.8; v <= 1.801; v += 0.2) {
    tickPts.push(new THREE.Vector3(v, -1.8, 0), new THREE.Vector3(v, -1.73, 0));
    tickPts.push(new THREE.Vector3(-1.8, v, 0), new THREE.Vector3(-1.73, v, 0));
  }
  const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts), new THREE.LineBasicMaterial({ color: blueprint, transparent: true, opacity: 0.42 }));
  ticks.position.z = -0.4;
  g.add(ticks);

  // 环绕卫星：三个小光点各走各的倾角轨道
  const sats = [];
  for (let i = 0; i < 3; i++) {
    const sg = new THREE.Group();
    sg.add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: bright })));
    sg.add(makeSprite(blueprint, 0.46, 0.7, true));
    g.add(sg);
    sats.push({ sg, radius: 1.85 + 0.2 * i, speed: 0.42 + 0.15 * i, phase: i * 2.1, tilt: 0.45 + i * 0.55 });
  }
  const dust = makeFloatingDust({ count: 28, color: blueprint, size: 0.1, opacity: 0.42, rx: 3, ry: 2.2, z: -0.2, rz: 0.6, seed: 23, additive: true });
  g.add(dust.points);

  return {
    group: g,
    update(t, m, _playing, dt) {
      icoGroup.rotation.x = 0.18 + t * 0.12 + m.y * 0.22;
      icoGroup.rotation.y = t * 0.2 + m.x * 0.28;
      icoGroup.scale.setScalar(1 + m.pulse * 0.06);
      inner.rotation.x = t * 0.22;
      inner.rotation.z = -t * 0.36;
      const sx = Math.sin(t * 0.6) * 2.35;
      scanLine.position.x = sx;
      scanGlow.position.x = sx;
      scanLine.material.opacity = 0.32 + 0.24 * Math.abs(Math.cos(t * 0.6)) + m.pulse * 0.28;
      scanGlow.material.opacity = 0.18 + 0.12 * Math.abs(Math.cos(t * 0.6)) + m.pulse * 0.2;
      line.opacity = 0.68 + 0.1 * Math.sin(t * 1.4) + m.energy * 0.14;
      for (const s of sats) {
        const a = t * s.speed + s.phase;
        s.sg.position.set(Math.cos(a) * s.radius, Math.sin(a) * s.radius * Math.cos(s.tilt), Math.sin(a) * s.radius * Math.sin(s.tilt));
      }
      dust.update(t, dt, m.energy);
      g.rotation.x = m.y * 0.08;
      g.rotation.y = m.x * 0.1;
    },
  };
}

function vinylScene(p, tex) {
  const g = new THREE.Group();
  const rnd = mulberry32(31);
  const gold = p.accent;

  const backingGlow = makeSprite(gold, 4.6, 0.13, true);
  backingGlow.position.set(0, 0, -0.72);
  g.add(backingGlow);

  // 唱片：外层负责倾斜视差，spin 子组绕本地 Z 轴真正自转（中心 logo 跟着转）
  const disc = new THREE.Group();
  disc.rotation.x = -0.35;
  g.add(disc);
  const spin = new THREE.Group();
  disc.add(spin);
  const vinylMat = new THREE.MeshStandardMaterial({ color: 0x121214, metalness: 0.55, roughness: 0.28 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.055, 80), vinylMat);
  body.rotation.x = Math.PI / 2;
  spin.add(body);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.028, 10, 100), new THREE.MeshStandardMaterial({ color: 0x2e2e33, metalness: 0.7, roughness: 0.25 }));
  rim.position.z = 0.03;
  spin.add(rim);
  const grooveMat = new THREE.MeshStandardMaterial({ color: 0x3d3d44, metalness: 0.7, roughness: 0.35 });
  for (let r = 0.78; r <= 1.8; r += 0.127) {
    const groove = new THREE.Mesh(new THREE.TorusGeometry(r, 0.007, 6, 100), grooveMat);
    groove.position.z = 0.034;
    spin.add(groove);
  }
  const labelMat = tex
    ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 })
    : new THREE.MeshStandardMaterial({ color: gold, roughness: 0.55 });
  const label = new THREE.Mesh(new THREE.CircleGeometry(0.64, 56), labelMat);
  label.position.z = 0.045;
  spin.add(label);
  const labelRing = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.022, 8, 64), new THREE.MeshStandardMaterial({ color: gold, metalness: 0.6, roughness: 0.35 }));
  labelRing.position.z = 0.046;
  spin.add(labelRing);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), new THREE.MeshBasicMaterial({ color: 0x090909 }));
  hole.position.z = 0.052;
  spin.add(hole);
  // 随光线缓慢摆动的高光弧（不随唱片转）
  const sheen = new THREE.Mesh(new THREE.RingGeometry(1.02, 1.84, 64, 1, -0.45, 0.95), additiveMat(0xffffff, 0.075));
  sheen.material.side = THREE.DoubleSide;
  sheen.position.z = 0.046;
  disc.add(sheen);

  // 唱针臂：支点在后上方，播放时落针、暂停时抬起
  const armMat = new THREE.MeshStandardMaterial({ color: p.ink, metalness: 0.65, roughness: 0.3 });
  const goldMat = new THREE.MeshStandardMaterial({ color: gold, metalness: 0.55, roughness: 0.32 });
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.16, 24), armMat);
  post.rotation.x = Math.PI / 2;
  post.position.set(1.75, 1.05, 0.18);
  g.add(post);
  const armPivot = new THREE.Group();
  armPivot.position.set(1.75, 1.05, 0.34);
  g.add(armPivot);
  const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.7, 0.055), armMat);
  armBar.position.set(0, -0.85, 0);
  armPivot.add(armBar);
  const counter = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.26, 16), armMat);
  counter.rotation.z = Math.PI / 2;
  counter.position.set(0, 0.24, 0);
  armPivot.add(counter);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 0.08), goldMat);
  head.position.set(0, -1.74, 0.02);
  armPivot.add(head);
  const needle = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.3, roughness: 0.4 }));
  needle.position.set(0, -1.93, 0.02);
  needle.rotation.x = Math.PI;
  armPivot.add(needle);
  const armRestZ = -0.28, armPlayZ = -0.58;
  let armZ = armRestZ;

  // 暖色尘埃 + 悬浮音符八面体
  const dust = makeFloatingDust({ count: 26, color: gold, size: 0.11, opacity: 0.48, rx: 3, ry: 2, z: 0.2, rz: 0.6, seed: 41, additive: true });
  g.add(dust.points);
  const notes = [];
  for (let i = 0; i < 3; i++) {
    const n = new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), new THREE.MeshBasicMaterial({ color: i % 2 ? gold : p.ink, transparent: true, opacity: 0.72 }));
    n.position.set(-1.8 + i * 1.7, 1.15 + (i % 2) * 0.28, 0.42);
    g.add(n);
    notes.push({ mesh: n, phase: i * 2.2, baseX: n.position.x, baseY: n.position.y });
  }

  let spinSpeed = 0.12, spinAngle = 0;
  return {
    group: g,
    update(t, m, playing, dt) {
      const step = dt > 0 ? dt : 0;
      const targetSpeed = playing ? 1.55 : 0.1;
      spinSpeed += (targetSpeed - spinSpeed) * Math.min(1, step * 2.2);
      spinAngle += spinSpeed * step * (1 + m.energy * 0.25);
      spin.rotation.z = spinAngle;
      const targetArm = playing ? armPlayZ : armRestZ;
      armZ += (targetArm - armZ) * Math.min(1, step * 3);
      armPivot.rotation.z = armZ + Math.sin(t * 1.3) * 0.008 + m.pulse * 0.035;
      disc.rotation.x = -0.35 + m.y * 0.12;
      disc.rotation.y = m.x * 0.16;
      sheen.rotation.z = -spinAngle * 0.35 + Math.sin(t * 0.5) * 0.2;
      sheen.material.opacity = 0.055 + 0.03 * Math.sin(t * 0.9) + m.energy * 0.04;
      backingGlow.material.opacity = 0.11 + 0.03 * Math.sin(t * 0.7) + (playing ? 0.05 : 0) + m.pulse * 0.08;
      dust.update(t, step, m.energy);
      for (const n of notes) {
        n.mesh.position.y = n.baseY + Math.sin(t * 0.8 + n.phase) * 0.13;
        n.mesh.position.x = n.baseX + Math.sin(t * 0.45 + n.phase) * 0.08;
        n.mesh.rotation.y = t * 0.8 + n.phase;
        n.mesh.rotation.x = t * 0.5 + n.phase * 0.5;
      }
      g.rotation.y = m.x * 0.2 + Math.sin(t * 0.2) * 0.03;
      g.rotation.x = Math.sin(t * 0.17) * 0.02;
    },
  };
}

function zenScene(p) {
  const g = new THREE.Group();
  const rnd = mulberry32(53);
  const stone = new THREE.MeshStandardMaterial({ color: 0x8a8880, roughness: 0.95, flatShading: true });
  const moss = new THREE.MeshStandardMaterial({ color: 0x6f8060, roughness: 1, flatShading: true });
  const sand = new THREE.LineBasicMaterial({ color: 0x8f8a7c, transparent: true, opacity: 0.5 });

  // 低多边形石组（五块，大小错落） + 柔和落影
  const specs = [[-0.9, -0.2, 0.72], [0.35, 0.35, 0.52], [1.15, -0.35, 0.38], [0.05, -0.72, 0.26], [1.7, 0.5, 0.3]];
  const stones = [];
  specs.forEach(([x, y, s], i) => {
    const geo = new THREE.DodecahedronGeometry(s, 0);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const f = 0.82 + 0.3 * Math.sin(k * 2.3 + i * 1.7);
      pos.setXYZ(k, pos.getX(k) * f, pos.getY(k) * f * 0.78, pos.getZ(k) * f);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, stone);
    mesh.position.set(x, y, -0.04 * i);
    g.add(mesh);
    const sh = makeSprite(0x000000, s * 2.7, 0.16, false);
    sh.position.set(x + 0.07, y - 0.12, -0.18 - i * 0.01);
    g.add(sh);
    stones.push({ mesh, baseY: y, phase: i * 1.4, shadow: sh, baseShadow: 0.16 });
  });

  // 苔藓团
  for (let i = 0; i < 5; i++) {
    const ms = new THREE.Mesh(new THREE.DodecahedronGeometry(0.15 + rnd() * 0.07, 0), moss);
    ms.scale.set(1.2, 0.38, 1);
    const around = stones[i % 3];
    ms.position.set(around.mesh.position.x + (rnd() * 2 - 1) * 0.55, around.mesh.position.y - 0.26 + rnd() * 0.1, -0.02);
    g.add(ms);
  }

  // 沙纹线（随主题三套耙纹切换）
  const sandGroup = new THREE.Group();
  sandGroup.position.z = -0.62;
  const pattern = root.querySelector('.art-zen')?.getAttribute('data-pattern') || 'ring';
  if (pattern === 'ring') {
    for (let r = 1.4; r <= 2.8; r += 0.22) {
      const pts = [];
      for (let a = 0; a <= 64; a++) {
        const th = (a / 64) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(th) * r, Math.sin(th) * r * 0.62, 0));
      }
      sandGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), sand));
    }
  } else {
    for (let y = -2.2; y <= 2.2; y += 0.26) {
      const pts = [];
      for (let x = -3; x <= 3; x += 0.12) {
        const yy = pattern === 'wave' ? y + Math.sin(x * 1.4 + y) * 0.14 : y;
        pts.push(new THREE.Vector3(x, yy, 0));
      }
      sandGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), sand));
    }
  }
  g.add(sandGroup);

  // 从主石向外扩散的三圈涟漪
  const ripples = [];
  for (let k = 0; k < 3; k++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x8f8a7c, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 64), mat);
    ring.position.set(-0.9, -0.2, -0.58);
    g.add(ring);
    ripples.push({ mesh: ring });
  }

  // 横向缓慢漂移的薄雾
  const mist = [];
  for (let i = 0; i < 8; i++) {
    const sp = makeSprite(0xffffff, 1.8 + rnd() * 1.6, 0.2 + rnd() * 0.1, false);
    sp.position.set((rnd() * 2 - 1) * 2.4, (rnd() * 2 - 1) * 1.4, -0.5 - rnd() * 0.3);
    g.add(sp);
    mist.push({ sp, phase: rnd() * Math.PI * 2, baseX: sp.position.x, baseOp: sp.material.opacity });
  }

  // 缓缓飘落又循环的叶片
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x7f906d, roughness: 0.85, flatShading: true, side: THREE.DoubleSide });
  const leaves = [];
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), leafMat);
    leaf.scale.set(1, 0.34, 0.16);
    g.add(leaf);
    leaves.push({ mesh: leaf, phase: rnd() * Math.PI * 2, baseX: (rnd() * 2 - 1) * 2.2, speed: 0.16 + rnd() * 0.14, z: 0.15 + i * 0.04 });
  }
  const dust = makeFloatingDust({ count: 14, color: 0xbfa76a, size: 0.08, opacity: 0.42, rx: 2.2, ry: 1.5, z: 0.1, rz: 0.3, seed: 59, additive: false });
  g.add(dust.points);

  return {
    group: g,
    update(t, m, _playing, dt) {
      for (const s of stones) {
        const bob = Math.sin(t * 0.55 + s.phase) * 0.035;
        s.mesh.position.y = s.baseY + bob;
        s.mesh.rotation.z = Math.sin(t * 0.3 + s.phase) * 0.06;
        s.mesh.scale.setScalar(1 + m.pulse * 0.04);
        s.shadow.position.y = s.baseY - 0.12 + bob * 0.6;
        s.shadow.material.opacity = s.baseShadow * (1 - Math.sin(t * 0.55 + s.phase) * 0.15);
      }
      ripples.forEach((r, k) => {
        const ph = loop01(t * 0.2 + k / 3);
        r.mesh.scale.setScalar(0.55 + ph * 1.9);
        r.mesh.material.opacity = (1 - ph) * 0.4 * (0.8 + 0.2 * Math.sin(t * 0.5));
      });
      for (const l of leaves) {
        const fall = loop01((t * l.speed + l.phase) / 3.8);
        l.mesh.position.set(
          l.baseX + Math.sin(t * 0.6 + l.phase * 2) * 0.42,
          2.0 - fall * 4.0,
          l.z
        );
        l.mesh.rotation.set(t * 0.8 + l.phase, t * 0.6 + l.phase, Math.sin(t * 1.1 + l.phase) * 0.6);
      }
      for (const w of mist) {
        w.sp.position.x = w.baseX + Math.sin(t * 0.08 + w.phase) * 1.1;
        w.sp.material.opacity = w.baseOp * (0.7 + 0.3 * Math.sin(t * 0.25 + w.phase));
      }
      dust.update(t, dt, m.energy);
      sandGroup.rotation.z = Math.sin(t * 0.16) * 0.008;
      g.rotation.x = m.y * 0.1;
      g.rotation.y = m.x * 0.12 + Math.sin(t * 0.18) * 0.02;
    },
  };
}

function brutalScene(p) {
  const g = new THREE.Group();
  const rnd = mulberry32(67);
  const yellow = toColor('#ccff00', '#ccff00');
  const red = toColor('#ff006e', '#ff006e');
  const mats = [
    new THREE.MeshLambertMaterial({ color: yellow }),
    new THREE.MeshLambertMaterial({ color: 0x111111 }),
    new THREE.MeshLambertMaterial({ color: red }),
    new THREE.MeshLambertMaterial({ color: 0xffffff }),
  ];
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000 });

  // 厚框碰撞积木（每块带独立深度，鼠标一动错位更夸张）
  const blocks = [];
  const specs = [
    [-1.1, 0.4, 0.3, 1.3, 1.1, 0.5],
    [0.2, -0.5, -0.2, 1.7, 0.9, 0.7],
    [1.35, 0.55, 0.15, 0.9, 1.4, 0.6],
    [-0.3, 1.2, -0.4, 1.1, 0.6, 0.5],
    [0.9, -1.08, -0.05, 0.82, 0.52, 0.5],
  ];
  specs.forEach(([x, y, z, w, h, d], i) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(geo, mats[i % mats.length]);
    m.position.set(x, y, z);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
    edges.scale.setScalar(1.002);
    m.add(edges);
    g.add(m);
    blocks.push({ mesh: m, base: [x, y, z], depth: 0.55 + i * 0.35, phase: i * 1.3 });
  });

  // 环绕的小积木/四面体
  const orbit = new THREE.Group();
  g.add(orbit);
  const orbiters = [];
  for (let i = 0; i < 5; i++) {
    const geo = i % 2 ? new THREE.TetrahedronGeometry(0.17, 0) : new THREE.BoxGeometry(0.24, 0.24, 0.24);
    const mesh = new THREE.Mesh(geo, mats[(i + 1) % mats.length]);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
    edges.scale.setScalar(1.004);
    mesh.add(edges);
    orbit.add(mesh);
    orbiters.push({ mesh, angle: i * 1.25, radius: 1.15 + 0.16 * i, speed: 0.35 + 0.12 * i, tilt: 0.3 * i, phase: i });
  }

  // 会滚动的黑黄警示条（CanvasTexture，无外部资源）
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  let stripeTex = null;
  if (ctx) {
    ctx.fillStyle = '#ccff00';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#111111';
    for (let k = -64; k < 128; k += 32) {
      ctx.beginPath();
      ctx.moveTo(k, 0); ctx.lineTo(k + 16, 0); ctx.lineTo(k + 16 + 64, 64); ctx.lineTo(k + 64, 64);
      ctx.closePath(); ctx.fill();
    }
    stripeTex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) stripeTex.colorSpace = THREE.SRGBColorSpace;
    stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
    stripeTex.repeat.set(2.6, 1);
  }
  const barGeo = new THREE.PlaneGeometry(2.1, 0.34);
  const stripe = new THREE.Mesh(barGeo, stripeTex ? new THREE.MeshBasicMaterial({ map: stripeTex }) : new THREE.MeshBasicMaterial({ color: yellow }));
  stripe.position.set(-1.12, -1.35, -0.08);
  stripe.rotation.z = 0.06;
  const stripeEdge = new THREE.LineSegments(new THREE.EdgesGeometry(barGeo), edgeMat);
  stripe.add(stripeEdge);
  g.add(stripe);

  // 右上角旋转的白色圆环
  const star = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.11, 8, 24), mats[3]);
  star.position.set(1.78, 1.18, 0.1);
  const starEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.TorusGeometry(0.34, 0.11, 8, 24)), edgeMat);
  star.add(starEdge);
  g.add(star);

  // 几粒硬边小点（不用柔和光晕，保持野兽派硬朗）
  const dots = [];
  for (let i = 0; i < 6; i++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mats[i % 3 === 0 ? 2 : 0]);
    d.position.set((rnd() * 2 - 1) * 2.2, (rnd() * 2 - 1) * 1.3, -0.2);
    g.add(d);
    dots.push({ mesh: d, phase: rnd() * Math.PI * 2, baseY: d.position.y });
  }

  return {
    group: g,
    update(t, m) {
      for (const b of blocks) {
        const d = b.depth;
        b.mesh.rotation.z = Math.sin(t * 0.55 + b.phase) * 0.16 + m.x * 0.3 * d;
        b.mesh.rotation.x = Math.cos(t * 0.42 + b.phase) * 0.12 + m.y * 0.22 * d;
        b.mesh.rotation.y = Math.sin(t * 0.5 + b.phase * 0.7) * 0.2 + m.x * 0.18 * d;
        b.mesh.position.x = b.base[0] + Math.sin(t * 0.7 + b.phase) * 0.07 + m.x * 0.2 * d;
        b.mesh.position.y = b.base[1] + Math.cos(t * 0.6 + b.phase * 1.1) * 0.07 - m.y * 0.14 * d;
        b.mesh.scale.setScalar(1 + m.pulse * 0.13 * (0.55 + 0.45 * Math.sin(b.phase + 1.2)));
      }
      orbit.rotation.z = t * 0.25;
      orbit.rotation.x = Math.sin(t * 0.3) * 0.3 + m.y * 0.2;
      for (const o of orbiters) {
        const a = t * o.speed + o.angle;
        o.mesh.position.set(Math.cos(a) * o.radius, Math.sin(a) * o.radius * Math.cos(o.tilt), Math.sin(a) * o.radius * Math.sin(o.tilt));
        o.mesh.rotation.set(t * 1.1 + o.phase, t * 0.8 + o.phase, t * 0.5);
      }
      star.rotation.z = t * 0.8;
      star.rotation.x = t * 0.45;
      star.position.x = 1.78 + Math.sin(t * 0.5) * 0.15;
      star.position.y = 1.18 + Math.cos(t * 0.6) * 0.15;
      if (stripeTex) stripeTex.offset.x = (t * 0.35) % 1;
      stripe.rotation.z = 0.06 + Math.sin(t * 0.8) * 0.02 + m.pulse * 0.05;
      for (const d of dots) {
        d.mesh.position.y = d.baseY + Math.sin(t * 1.2 + d.phase) * 0.16;
        d.mesh.rotation.x = t + d.phase;
        d.mesh.rotation.y = t * 0.7 + d.phase;
      }
      g.rotation.y = m.x * 0.14 + Math.sin(t * 0.2) * 0.03;
      g.rotation.x = m.y * 0.08;
    },
  };
}

function vhsScene(p) {
  const g = new THREE.Group();
  const rnd = mulberry32(79);
  const cyan = toColor('#00ffff', '#00ffff');
  const magenta = toColor('#ff2bd6', '#ff2bd6');
  const cream = toColor('#ede5cc', '#ede5cc');
  const vivid = toColor('#ff7a1a', '#ff7a1a');

  const glow = makeSprite(magenta, 4.9, 0.12, true);
  glow.position.set(0, 0, -0.9);
  g.add(glow);

  const cassette = new THREE.Group();
  g.add(cassette);
  const shellMat = new THREE.MeshStandardMaterial({ color: 0x2b2620, roughness: 0.72, metalness: 0.15, transparent: true, opacity: 0.86 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.2, 0.42), shellMat);
  cassette.add(box);
  const boxEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(3.6, 2.2, 0.42)), new THREE.LineBasicMaterial({ color: cyan, transparent: true, opacity: 0.4 }));
  cassette.add(boxEdges);

  const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.1), new THREE.MeshStandardMaterial({ color: 0x3b332b, roughness: 0.8, transparent: true, opacity: 0.82 }));
  panel.position.set(0, 0.08, 0.22);
  cassette.add(panel);
  const labelStrip = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 0.34), new THREE.MeshStandardMaterial({ color: cream, roughness: 0.72 }));
  labelStrip.position.set(0, 0.87, 0.22);
  cassette.add(labelStrip);
  const labelAccent = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.34), new THREE.MeshBasicMaterial({ color: vivid }));
  labelAccent.position.set(1.19, 0.87, 0.226);
  cassette.add(labelAccent);

  // 双卷轴：播放时差速转动
  const spools = [];
  [-0.78, 0.78].forEach((x, idx) => {
    const sp = new THREE.Group();
    sp.position.set(x, 0.08, 0.275);
    cassette.add(sp);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 20), new THREE.MeshStandardMaterial({ color: 0x1a1713 }));
    hub.rotation.x = Math.PI / 2;
    sp.add(hub);
    const outer = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.09, 10, 36), new THREE.MeshStandardMaterial({ color: 0x2f2a24, roughness: 0.6 }));
    sp.add(outer);
    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.03, 8, 24), new THREE.MeshStandardMaterial({ color: 0xd9d2b8, roughness: 0.5, metalness: 0.2 }));
    sp.add(hubRing);
    for (let k = 0; k < 6; k++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.04), new THREE.MeshStandardMaterial({ color: 0xd9d2b8, roughness: 0.5 }));
      spoke.rotation.z = (k / 6) * Math.PI;
      sp.add(spoke);
    }
    spools.push({ group: sp, dir: idx ? -1 : 1, angle: idx * 0.6 });
  });
  const tapeBand = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.08, 0.04), new THREE.MeshBasicMaterial({ color: 0x54483a }));
  tapeBand.position.set(0, -0.38, 0.3);
  cassette.add(tapeBand);
  [-1.2, 1.2].forEach((x) => {
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.12, 20), new THREE.MeshBasicMaterial({ color: 0x0d0a12 }));
    hole.position.set(x, -0.82, 0.232);
    cassette.add(hole);
  });

  // 红蓝错位重影（线框幽灵，随故障抖动）
  const ghostMatC = new THREE.MeshBasicMaterial({ color: cyan, transparent: true, opacity: 0.1, wireframe: true, depthWrite: false });
  const ghostC = new THREE.Mesh(new THREE.BoxGeometry(3.66, 2.26, 0.42), ghostMatC);
  ghostC.position.x = 0.07;
  cassette.add(ghostC);
  const ghostMatM = new THREE.MeshBasicMaterial({ color: magenta, transparent: true, opacity: 0.1, wireframe: true, depthWrite: false });
  const ghostM = new THREE.Mesh(new THREE.BoxGeometry(3.66, 2.26, 0.42), ghostMatM);
  ghostM.position.x = -0.07;
  cassette.add(ghostM);

  // 飘过的故障色条 + 纵向跟踪噪声带
  const bars = [];
  const barColors = [cyan, magenta, cream, cyan, magenta];
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.6 + rnd() * 1.8, 0.035 + rnd() * 0.045), additiveMat(barColors[i % barColors.length], 0.28));
    bar.position.set((rnd() * 2 - 1) * 1.2, (rnd() * 2 - 1) * 0.95, 0.5);
    g.add(bar);
    bars.push({ mesh: bar, phase: rnd() * Math.PI * 2, speed: 0.6 + rnd() * 1.2, baseX: bar.position.x });
  }
  const track = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.14), additiveMat(cream, 0.12));
  track.position.z = 0.55;
  g.add(track);

  // 播放三角（OSD ▶）
  const playArrow = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.3, 3), new THREE.MeshBasicMaterial({ color: cream, transparent: true, opacity: 0.45 }));
  playArrow.rotation.z = -Math.PI / 2;
  playArrow.position.set(2.06, 0.8, 0.3);
  cassette.add(playArrow);

  const dust = makeFloatingDust({ count: 34, color: cream, size: 0.08, opacity: 0.38, rx: 3, ry: 2.2, z: 0.1, rz: 0.6, seed: 83, additive: true });
  g.add(dust.points);

  return {
    group: g,
    update(t, m, playing, dt) {
      const step = dt > 0 ? dt : 0;
      for (const sp of spools) {
        sp.angle += (playing ? 2.5 : 0.14) * step * sp.dir;
        sp.group.rotation.z = sp.angle;
      }
      // 周期性故障包络 + 点击脉冲
      const burst = Math.max(0, Math.sin(t * 1.3) * Math.sin(t * 2.7) + Math.sin(t * 0.45) * 0.6 - 0.38);
      const glitch = burst * (0.55 + m.pulse * 1.8) + m.pulse * 0.25;
      ghostC.position.x = 0.07 + glitch * 0.1 + Math.sin(t * 43) * glitch * 0.03;
      ghostM.position.x = -0.07 - glitch * 0.1 - Math.sin(t * 39) * glitch * 0.03;
      ghostMatC.opacity = 0.09 + glitch * 0.14 + m.energy * 0.05;
      ghostMatM.opacity = 0.09 + glitch * 0.14 + m.energy * 0.05;
      for (const b of bars) {
        b.mesh.position.x = b.baseX + Math.sin(t * b.speed + b.phase) * 0.55;
        b.mesh.material.opacity = 0.1 + 0.26 * Math.max(0, Math.sin(t * b.speed * 1.7 + b.phase)) + glitch * 0.28;
      }
      track.position.y = loop01(t * 0.32 + 0.5) * 4.6 - 2.3;
      track.material.opacity = 0.07 + 0.05 * Math.sin(t * 2);
      playArrow.material.opacity = playing ? 0.42 + 0.36 * Math.sin(t * 3.2) : 0.1;
      glow.material.opacity = 0.1 + 0.04 * Math.sin(t * 0.8) + glitch * 0.12 + m.pulse * 0.08;
      dust.update(t, step, m.energy);
      cassette.rotation.x = -0.14 + m.y * 0.15;
      cassette.rotation.y = m.x * 0.22;
      cassette.rotation.z = Math.sin(t * 0.3) * 0.015;
      cassette.position.y = Math.sin(t * 0.5) * 0.04;
      g.rotation.x = m.y * 0.08;
      g.rotation.y = m.x * 0.12;
    },
  };
}

function botanicalScene(p) {
  const g = new THREE.Group();
  const rnd = mulberry32(97);
  const green = toColor('#2d4a2d', '#2d4a2d');
  const gold = toColor('#8b6914', '#8b6914');
  const blush = toColor('#c25b6c', '#c25b6c');
  const cream = toColor('#f7eadf', '#f7eadf');

  const halo = makeSprite(gold, 4.8, 0.08, true);
  halo.position.z = -0.82;
  g.add(halo);

  // 玻璃钟罩（半透明球冠 + 金色上下口沿 + 顶部圆钮 + 高光）
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.7, 40, 28, 0, Math.PI * 2, 0, Math.PI * 0.62),
    new THREE.MeshPhysicalMaterial({ color: 0xdfe8d5, transparent: true, opacity: 0.2, roughness: 0.06, metalness: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  dome.position.y = -0.2;
  g.add(dome);
  const rimMat = new THREE.MeshStandardMaterial({ color: gold, metalness: 0.65, roughness: 0.28, transparent: true, opacity: 0.85 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.028, 10, 90), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.2 + Math.cos(Math.PI * 0.62) * 1.7;
  g.add(rim);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 16), rimMat);
  knob.position.y = 1.53;
  g.add(knob);
  const glint = makeSprite(0xffffff, 0.82, 0.32, true);
  glint.position.set(-0.85, 0.9, 0.6);
  g.add(glint);

  const foliage = new THREE.Group();
  g.add(foliage);

  // 主枝 + 两条侧枝
  const stemMat = new THREE.MeshStandardMaterial({ color: green, roughness: 0.75 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 2.1, 8), stemMat);
  stem.position.y = -0.15;
  foliage.add(stem);
  const branches = [];
  [[0.45, 0.5, -0.55], [-0.42, 0.25, 0.5]].forEach(([x, y, rot], i) => {
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.022, 0.8, 6), stemMat);
    br.position.set(x, y, 0.02);
    br.rotation.z = rot;
    foliage.add(br);
    branches.push(br);
  });

  // 叶片：每片有独立支点，轻轻摇曳
  const leafMat = new THREE.MeshStandardMaterial({ color: green, roughness: 0.72, side: THREE.DoubleSide, transparent: true, opacity: 0.86 });
  const leafGeo = new THREE.SphereGeometry(0.32, 14, 10);
  const leaves = [];
  for (let i = 0; i < 8; i++) {
    const y = -0.9 + i * 0.25;
    const side = i % 2 ? 1 : -1;
    const pivot = new THREE.Group();
    pivot.position.set(0, y, 0);
    foliage.add(pivot);
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.scale.set(1.25, 0.12, 0.55);
    leaf.position.set(side * 0.4, 0, 0);
    leaf.rotation.z = side * 0.4;
    pivot.add(leaf);
    leaves.push({ pivot, side, phase: rnd() * Math.PI * 2, baseZ: side * 0.42, leaf });
  }

  // 两朵山茶花：多瓣 + 金蕊，微微开合
  const flowers = [];
  function makeFlower(x, y, z, scale, petalColor, phase) {
    const fl = new THREE.Group();
    fl.position.set(x, y, z);
    fl.scale.setScalar(scale);
    const center = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), new THREE.MeshStandardMaterial({ color: gold, roughness: 0.55 }));
    fl.add(center);
    const petalMat = new THREE.MeshStandardMaterial({ color: petalColor, roughness: 0.62, side: THREE.DoubleSide });
    const petalMat2 = new THREE.MeshStandardMaterial({ color: cream, roughness: 0.66, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });
    for (let ring = 0; ring < 2; ring++) {
      const n = ring === 0 ? 6 : 5;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + ring * 0.55;
        const r = ring === 0 ? 0.2 : 0.12;
        const petal = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), ring === 0 ? petalMat : petalMat2);
        petal.scale.set(1.5, 0.5, 0.95);
        petal.position.set(Math.cos(a) * r, Math.sin(a) * r, ring * 0.03);
        petal.rotation.z = a;
        fl.add(petal);
      }
    }
    foliage.add(fl);
    flowers.push({ group: fl, base: scale, phase });
  }
  makeFlower(0.3, 1.02, 0.14, 1.0, blush, 0.2);
  makeFlower(-0.42, 0.62, 0.08, 0.72, toColor('#d98a8f', '#d98a8f'), 2.1);

  // 花粉金尘 + 飘落花瓣
  const pollen = makeFloatingDust({ count: 60, color: gold, size: 0.085, opacity: 0.55, rx: 1.3, ry: 1.1, z: 0.15, rz: 0.55, seed: 101, additive: true });
  pollen.points.position.y = 0.12;
  g.add(pollen.points);
  const petals = [];
  const petalCols = [blush, cream, toColor('#d98a8f', '#d98a8f')];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshStandardMaterial({ color: petalCols[i % petalCols.length], roughness: 0.7, side: THREE.DoubleSide }));
    m.scale.set(1, 0.36, 0.22);
    g.add(m);
    petals.push({ mesh: m, phase: rnd() * Math.PI * 2, baseX: (rnd() * 2 - 1) * 1.25, speed: 0.14 + rnd() * 0.14, z: 0.1 + rnd() * 0.45 });
  }

  return {
    group: g,
    update(t, m, _playing, dt) {
      for (const l of leaves) {
        l.pivot.rotation.z = l.baseZ + Math.sin(t * 1.2 + l.phase) * 0.09 + Math.sin(t * 0.5 + l.phase) * 0.04 + m.energy * 0.07 * l.side;
        l.pivot.rotation.x = Math.sin(t * 0.8 + l.phase) * 0.05;
        l.leaf.scale.set(1.25 + Math.sin(t * 0.9 + l.phase) * 0.04, 0.12, 0.55);
      }
      for (const f of flowers) {
        f.group.rotation.z = Math.sin(t * 0.9 + f.phase) * 0.09 + Math.sin(t * 0.4 + f.phase) * 0.04;
        f.group.scale.setScalar(f.base * (1 + 0.04 * Math.sin(t * 1.3 + f.phase) + m.pulse * 0.07));
      }
      foliage.rotation.z = Math.sin(t * 0.6) * 0.03 + m.x * 0.04;
      foliage.rotation.x = Math.sin(t * 0.45) * 0.025 + m.y * 0.03;
      pollen.update(t, dt, m.energy);
      for (const pt of petals) {
        const fall = loop01((t * pt.speed + pt.phase) / 3.4);
        pt.mesh.position.set(pt.baseX + Math.sin(t * 0.55 + pt.phase * 2) * 0.38, 1.55 - fall * 3.25, pt.z);
        pt.mesh.rotation.set(t * 0.9 + pt.phase, t * 0.7 + pt.phase, Math.sin(t * 1.2 + pt.phase) * 0.7);
      }
      glint.position.x = -0.85 + Math.sin(t * 0.4) * 0.15;
      glint.material.opacity = 0.24 + 0.14 * Math.sin(t * 1.1) + m.energy * 0.14;
      halo.material.opacity = 0.06 + 0.02 * Math.sin(t * 0.7) + m.pulse * 0.06;
      g.rotation.x = m.y * 0.11;
      g.rotation.y = Math.sin(t * 0.3) * 0.1 + m.x * 0.16;
    },
  };
}

function buildThemeScene(theme, p, tex) {
  switch (theme) {
    case 'arcana': return arcanaScene(p);
    case 'cyanotype': return cyanotypeScene(p);
    case 'vinyl': return vinylScene(p, tex);
    case 'zen': return zenScene(p);
    case 'brutal': return brutalScene(p);
    case 'vhs': return vhsScene(p);
    case 'botanical': return botanicalScene(p);
    default: return arcanaScene(p);
  }
}

// ------------------------------------------------------------------ 灯光、对齐与渲染

function addThemeLights(sceneObj, theme) {
  const amb = new THREE.AmbientLight(0xffffff, theme === 'zen' || theme === 'cyanotype' || theme === 'botanical' || theme === 'brutal' ? 1.15 : 0.95);
  const key = new THREE.DirectionalLight(0xffffff, theme === 'zen' ? 0.65 : 1.0);
  key.position.set(3, 4, 5);
  const rimColors = { arcana: 0xffd27a, cyanotype: 0x9fe8ff, vinyl: 0xffb37a, zen: 0xfff5dd, brutal: 0xffffff, vhs: 0x00ffff, botanical: 0xffe2a8 };
  const rim = new THREE.DirectionalLight(rimColors[theme] || 0xffffff, theme === 'brutal' ? 0.3 : 0.62);
  rim.position.set(-4, -2, -3);
  sceneObj.add(amb, key, rim);
}

function resize() {
  if (!renderer || !stage) return;
  const r = stage.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setSize(w, h, false);
  if (camera) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

// 每个主题在展台画布里的构图（x/y 为画布内的比例，s 为缩放）：画布约 390×190，场景按高度撑满又留出呼吸边
const STAGE_VIEW = {
  arcana: { x: 0.5, y: 0.52, s: 1.16 },
  cyanotype: { x: 0.5, y: 0.52, s: 1.08 },
  vinyl: { x: 0.49, y: 0.53, s: 1.04 },
  zen: { x: 0.5, y: 0.52, s: 1.12 },
  brutal: { x: 0.5, y: 0.52, s: 1.12 },
  vhs: { x: 0.5, y: 0.52, s: 1.16 },
  botanical: { x: 0.5, y: 0.52, s: 1.1 },
};

function layoutScene() {
  if (!stage || !currentScene) return;
  const sr = stage.getBoundingClientRect();
  if (!sr.width || !sr.height) return;
  const theme = root.getAttribute('data-theme') || 'arcana';
  const view = STAGE_VIEW[theme] || { x: 0.5, y: 0.52, s: 1.06 };
  const visibleH = 2 * 8.4 * Math.tan(((camera ? camera.fov : 42) * Math.PI) / 360);
  const visibleW = visibleH * (sr.width / sr.height);
  currentScene.group.position.set((view.x - 0.5) * visibleW, -(view.y - 0.5) * visibleH, 0);
  currentScene.baseScale = view.s;
  const appear = reduced ? 1 : 0.88 + 0.12 * (1 - Math.pow(1 - (currentScene.appear || 0), 3));
  currentScene.group.scale.setScalar(view.s * appear);
}

function applyThemeMeta(theme) {
  const meta = ART_META[theme] || ART_META.arcana;
  if (metaTheme) metaTheme.textContent = meta.name;
  if (metaTitle) metaTitle.textContent = meta.title;
  if (metaDesc) metaDesc.textContent = meta.desc;
}

function disposeScene(sceneObj) {
  if (!sceneObj) return;
  sceneObj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
        if (m.map && m.map !== logoTexture && m.map !== glowTex) m.map.dispose();
        m.dispose();
      });
    }
  });
}

function ensureScene() {
  if (!renderer) return;
  const theme = root.getAttribute('data-theme') || 'arcana';
  if (theme === currentTheme && currentScene) return;
  if (currentScene) {
    scene.remove(currentScene.group);
    disposeScene(currentScene.group);
  }
  currentTheme = theme;
  scene = new THREE.Scene();
  currentScene = buildThemeScene(theme, palette(), logoTexture);
  currentScene.appear = reduced ? 1 : 0;
  currentScene.baseScale = 1;
  scene.add(currentScene.group);
  addThemeLights(scene, theme);
  applyThemeMeta(theme);
  resize();
  layoutScene();
}

function frame(ts) {
  raf = 0;
  if (!enabled || document.hidden || !renderer || !currentScene || !stageVisible) return;
  const now = ts || performance.now();
  let dt = lastTs ? (now - lastTs) / 1000 : 0.016;
  lastTs = now;
  dt = Math.min(0.05, Math.max(0.001, dt));
  clock += dt;
  const k = 1 - Math.exp(-7 * dt);
  mx += (tx - mx) * k;
  my += (ty - my) * k;
  energy = Math.max(0, energy - dt * 1.9);
  pulse = Math.max(0, pulse - dt * 2.3);
  const m = { x: mx, y: my, energy, pulse };

  // 切换主题时的入场动画：从 0.88 轻轻弹到 1
  if (currentScene.appear < 1) {
    currentScene.appear = Math.min(1, currentScene.appear + dt * 2.1);
    const e = 1 - Math.pow(1 - currentScene.appear, 3);
    currentScene.group.scale.setScalar((currentScene.baseScale || 1) * (0.88 + 0.12 * e));
  } else {
    currentScene.group.scale.setScalar(currentScene.baseScale || 1);
  }

  const playing = !!(window.ZF_MUSIC && window.ZF_MUSIC.state().music);
  currentScene.update(reduced ? 0 : clock, m, playing, reduced ? 0 : dt);

  // 相机随鼠标轻微偏移，和组内旋转叠加出更自然的景深
  if (camera) {
    camera.position.x = mx * 0.34;
    camera.position.y = -my * 0.22;
    camera.position.z = 8.4;
    camera.lookAt(0, 0, 0);
  }
  renderer.render(scene, camera);
  if (!reduced) raf = requestAnimationFrame(frame);
}

function ensureFrame() {
  if (!raf && enabled && !document.hidden && renderer && stageVisible) raf = requestAnimationFrame(frame);
}
function stopFrame() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastTs = 0;
}

// ------------------------------------------------------------------ logo 3D 视差浮雕

function logoFrame() {
  logoRaf = 0;
  if (!logoImg || !enabled || reduced) return;
  logoTx += (logoMx - logoTx) * 0.15;
  logoTy += (logoMy - logoTy) * 0.15;
  logoImg.style.transform = `rotateX(${(-logoTy * 11).toFixed(2)}deg) rotateY(${(logoTx * 13).toFixed(2)}deg) translateZ(6px)`;
  if (logoWrap) logoWrap.style.setProperty('--logo-sheen', (50 + logoTx * 70).toFixed(1) + '%');
  if (Math.abs(logoMx - logoTx) > 0.002 || Math.abs(logoMy - logoTy) > 0.002) logoRaf = requestAnimationFrame(logoFrame);
}

function onPointer(e) {
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  const d = Math.hypot(nx - tx, ny - ty);
  if (d > 0.0005) energy = Math.min(1, energy + d * 2.4);
  tx = nx; ty = ny;
  logoMx = nx; logoMy = ny;
  ensureFrame();
  if (!logoRaf && enabled && !reduced) logoRaf = requestAnimationFrame(logoFrame);
}

function sync() {
  showcase?.classList.toggle('is-off', !enabled);
  root.classList.toggle('is-3d-off', !enabled);
  if (btn3d) {
    btn3d.classList.toggle('is-active', enabled);
    btn3d.setAttribute('aria-pressed', String(enabled));
    btn3d.title = enabled ? '3D 视觉特效：开（点一下关）' : '3D 视觉特效：关（点一下开）';
  }
  if (enabled) { ensureScene(); ensureFrame(); }
  else {
    stopFrame();
    if (logoImg) logoImg.style.transform = '';
    if (logoWrap) logoWrap.style.setProperty('--logo-sheen', '120%');
  }
}

function init() {
  if (!canvas || !stage || !showcase) return;
  // 先静默探测 WebGL，避免禁用硬件加速时 three.js 自己往控制台打 error
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true })
      || canvas.getContext('webgl', { alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch { gl = null; }
  if (gl) {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      renderer.setClearColor(0x000000, 0);
      camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0, 8.4);
      webglOk = true;
    } catch {
      renderer = null;
      webglOk = false;
    }
  }
  if (!renderer) {
    canvas.hidden = true;
    showcase.classList.add('is-off');
    if (btn3d) { btn3d.hidden = true; btn3d.disabled = true; }
    enabled = false;
    webglOk = false;
  } else {
    glowTex = makeGlowTexture();
    try {
      logoTexture = new THREE.TextureLoader().load('assets/logo.jpg');
      if (THREE.SRGBColorSpace) logoTexture.colorSpace = THREE.SRGBColorSpace;
    } catch { logoTexture = null; }
  }
  if (btn3d) btn3d.addEventListener('click', () => {
    enabled = !enabled;
    lsSet(KEY, enabled ? '1' : '0');
    sync();
  });
  window.addEventListener('pointermove', onPointer, { passive: true });
  showcase.addEventListener('pointerdown', () => {
    if (!enabled) return;
    pulse = 1;
    ensureFrame();
  }, { passive: true });
  window.addEventListener('resize', () => { resize(); layoutScene(); if (enabled) ensureFrame(); });
  // 看板异步加载数据、对话栏挂载、切主题都会改变展台/画布尺寸：跟着重设分辨率与构图
  if ('ResizeObserver' in window) {
    try {
      const ro = new ResizeObserver(() => { resize(); layoutScene(); if (enabled) ensureFrame(); });
      ro.observe(stage);
      ro.observe(showcase);
    } catch { /* 忽略 */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopFrame();
    else { lastTs = 0; ensureFrame(); }
  });
  const mo = new MutationObserver(() => { if (enabled) { ensureScene(); layoutScene(); ensureFrame(); } });
  mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  // 展台滚出视口就暂停绘制，省电也让别的滚动更顺；回来再续上
  if ('IntersectionObserver' in window) {
    try {
      const io = new IntersectionObserver((entries) => {
        stageVisible = entries[0] ? entries[0].isIntersecting : true;
        if (stageVisible) ensureFrame();
        else stopFrame();
      }, { threshold: 0.02 });
      io.observe(showcase);
    } catch { /* 没有 IntersectionObserver 就始终当可见 */ }
  }
  sync();
  window.ZF_3D = {
    state: () => ({ enabled, webglOk, theme: currentTheme, hasScene: !!currentScene, reduced, stageVisible, heroVisible: stageVisible, pulse, energy }),
    set: (v) => { enabled = !!v; lsSet(KEY, enabled ? '1' : '0'); sync(); },
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
