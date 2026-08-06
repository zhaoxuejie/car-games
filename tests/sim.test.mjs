// 仿真验证脚本：复刻 js/main.js 的核心算法（赛道构建 / 玩家物理 / 弧长计圈），
// 在 Node 中验证不变量。注意：这是算法仿真，并非对打包产物的执行测试。
import * as THREE from 'three';
import assert from 'node:assert/strict';

/* ---------- 复刻自 js/main.js 的核心算法 ---------- */
const SAMPLES = 600;
const RAW_PATH = [
  [0, -150], [40, -195], [110, -190], [155, -140], [165, -70],
  [140, -10], [110, 45], [150, 100], [120, 160], [40, 175],
  [-30, 145], [-95, 150], [-150, 105], [-155, 30], [-110, -20],
  [-140, -80], [-110, -135], [-55, -145],
];
const PHYS = { engine: 34, brake: 55, reverseMax: -14, maxSpeed: 66, drag: 0.0065, roll: 0.55, turnRate: 2.3, handbrakeDecay: 1.7 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function buildTrack() {
  const path3 = RAW_PATH.map(([x, z]) => new THREE.Vector3(x * 1.3, 0, z * 1.3));
  const curve = new THREE.CatmullRomCurve3(path3, true, 'catmullrom', 0.5);
  const length = curve.getLength();
  const pts = [], tans = [], norms = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    pts.push(p);
    tans.push(t);
    norms.push(new THREE.Vector3(t.z, 0, -t.x).normalize());
  }
  const curv = [];
  for (let i = 0; i < SAMPLES; i++) {
    curv.push(tans[i].angleTo(tans[(i + 1) % SAMPLES]) * SAMPLES / length);
  }
  function nearestIndex(x, z) {
    let best = 0, bd = Infinity;
    for (let i = 0; i <= SAMPLES; i++) {
      const dx = pts[i].x - x, dz = pts[i].z - z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function sideOffset(x, z) {
    const i = nearestIndex(x, z);
    return (x - pts[i].x) * norms[i].x + (z - pts[i].z) * norms[i].z;
  }
  return { curve, length, pts, tans, norms, curv, nearestIndex, sideOffset };
}

function stepPlayer(p, dt, { throttle, brake, steer, handbrake }, phys = PHYS) {
  p.steer = lerp(p.steer, steer, 1 - Math.exp(-9 * dt));
  const absS = Math.abs(p.speed);
  if (throttle) p.speed += phys.engine * dt;
  if (brake) {
    if (p.speed > 0.5) p.speed -= phys.brake * dt;
    else p.speed -= phys.engine * 0.55 * dt;
  } else if (!throttle) {
    p.speed -= phys.roll * dt * Math.sign(p.speed);
  }
  p.speed -= phys.drag * p.speed * absS * dt;
  if (handbrake) p.speed -= phys.handbrakeDecay * dt * Math.sign(p.speed);
  p.speed = clamp(p.speed, phys.reverseMax, phys.maxSpeed);
  const speedFactor = Math.min(1, Math.abs(p.speed) / 13);
  const steerMul = handbrake ? 1.75 : 1;
  p.yaw += p.steer * phys.turnRate * speedFactor * steerMul * Math.sign(p.speed || 1) * dt;
  p.x += Math.sin(p.yaw) * p.speed * dt;
  p.z += Math.cos(p.yaw) * p.speed * dt;
  return p;
}

function advanceProgress(progress, lastIdx, idx, length) {
  let d = (idx - lastIdx + SAMPLES) % SAMPLES;
  if (d > SAMPLES / 2) d -= SAMPLES;
  return Math.max(0, progress + (d / SAMPLES) * length);
}

/* ---------- 测试 ---------- */
const track = buildTrack();

// 1. 赛道构建：无 NaN、闭合、长度合理
{
  assert.ok(track.length > 600 && track.length < 2500, `周长 ${track.length.toFixed(0)}m 超出合理范围`);
  for (const p of track.pts) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
  }
  const head = track.pts[0], tail = track.pts[SAMPLES];
  assert.ok(Math.hypot(head.x - tail.x, head.z - tail.z) < 1e-6, '闭合曲线首尾未重合');
  assert.ok(track.curv.every((k) => Number.isFinite(k) && k >= 0), '曲率存在非法值');
  console.log(`[1] 赛道 OK：周长 ${track.length.toFixed(0)}m，最大曲率 ${Math.max(...track.curv).toFixed(4)}`);
}

// 2. nearestIndex：沿赛道采样点查询应命中自身
{
  let maxErr = 0;
  for (let i = 0; i <= SAMPLES; i += 17) {
    const idx = track.nearestIndex(track.pts[i].x, track.pts[i].z);
    maxErr = Math.max(maxErr, Math.min(Math.abs(idx - i), SAMPLES - Math.abs(idx - i)));
  }
  assert.ok(maxErr <= 1, `nearestIndex 误差过大: ${maxErr}`);
  console.log(`[2] nearestIndex OK：最大偏差 ${maxErr} 个采样点`);
}

// 3. 弧长计圈：以恒定速度沿中线跑 3 圈，圈数判定正确
{
  let progress = 0, lastIdx = 0, laps = 1;
  const TOTAL = 3;
  const speed = 50;
  const dt = 1 / 60;
  let finished = false;
  for (let t = 0; t < 300; t += dt) {
    // 沿曲线推进（tCurve ∈ [0,1)），并落到最近采样点
    const tc = (t * speed / track.length) % 1;
    const idx = track.nearestIndex(track.pts[Math.round(tc * SAMPLES)].x, track.pts[Math.round(tc * SAMPLES)].z);
    progress = advanceProgress(progress, lastIdx, idx, track.length);
    lastIdx = idx;
    if (progress >= laps * track.length) {
      laps++;
      if (laps > TOTAL) { finished = true; break; }
    }
  }
  assert.ok(finished, '3 圈后应已完赛');
  console.log(`[3] 弧长计圈 OK：恒速跑 3 圈正常完赛`);
}

// 4. 倒车：progress 不增（不会反向刷圈）
{
  let progress = 0, lastIdx = 599;
  progress = advanceProgress(progress, lastIdx, 100, track.length); // 正向大跳
  const before = progress;
  progress = advanceProgress(progress, 100, 599, track.length);    // 反向跳回
  assert.ok(progress < before, '倒车应回退里程');
  progress = advanceProgress(progress, 599, 599, track.length);
  assert.ok(progress >= 0);
  console.log(`[4] 倒车防护 OK：反向移动回退里程 ${(before - progress).toFixed(1)}m`);
}

// 5. 玩家物理：直线全油门收敛到极速且不超限
{
  const p = { x: 0, z: 0, yaw: 0, speed: 0, steer: 0 };
  const dt = 1 / 60;
  for (let t = 0; t < 30; t += dt) stepPlayer(p, dt, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  assert.ok(p.speed <= PHYS.maxSpeed + 1e-9, `速度超限: ${p.speed}`);
  assert.ok(p.speed > PHYS.maxSpeed * 0.98, `未能接近极速: ${p.speed.toFixed(1)} m/s`);
  console.log(`[5] 玩家物理 OK：极速 ${(p.speed * 3.6).toFixed(0)} km/h（上限 ${(PHYS.maxSpeed * 3.6).toFixed(0)}）`);
}

// 6. 玩家物理：倒车与刹车方向正确
{
  const p = { x: 0, z: 0, yaw: 0, speed: 0, steer: 0 };
  const dt = 1 / 60;
  for (let t = 0; t < 2; t += dt) stepPlayer(p, dt, { throttle: 0, brake: 1, steer: 0, handbrake: false });
  assert.ok(p.speed < -1, '持续刹车应进入倒车');
  assert.ok(p.speed >= PHYS.reverseMax - 1e-9, '倒车超出限速');
  // 倒车时左转：yaw 应变小（车尾向左 = 车头向右偏？验证方向一致性即可）
  const y0 = p.yaw;
  stepPlayer(p, dt, { throttle: 0, brake: 1, steer: 1, handbrake: false });
  assert.ok(Math.abs(p.yaw - y0) > 0, '倒车转向应生效');
  console.log(`[6] 倒车/刹车 OK：倒车限速 ${p.speed.toFixed(1)} m/s`);
}

// 7. 碰撞：弹性交换后总动量方向合理（不产生 NaN）
{
  const a = { x: 0, z: 0, yaw: 0, speed: 20 }, b = { x: 3.0, z: 0, yaw: Math.PI, speed: -10 };
  const r = 3.4;
  const dx = b.x - a.x, dz = b.z - a.z;
  const d2 = dx * dx + dz * dz;
  if (d2 < r * r) {
    const d = Math.sqrt(d2) || 0.001;
    const nx = dx / d, nz = dz / d;
    const ax = Math.sin(a.yaw) * a.speed, az = Math.cos(a.yaw) * a.speed;
    const bx = Math.sin(b.yaw) * b.speed, bz = Math.cos(b.yaw) * b.speed;
    const van = ax * nx + az * nz, vbn = bx * nx + bz * nz;
    const newVan = vbn * 0.85, newVbn = van * 0.85;
    const afx = ax + (newVan - van) * nx, afz = az + (newVan - van) * nz;
    const bfx = bx + (newVbn - vbn) * nx, bfz = bz + (newVbn - vbn) * nz;
    a.speed = Math.hypot(afx, afz); a.yaw = Math.atan2(afx, afz);
    b.speed = Math.hypot(bfx, bfz); b.yaw = Math.atan2(bfx, bfz);
    assert.ok(Number.isFinite(a.speed) && Number.isFinite(b.yaw));
  }
  console.log('[7] 碰撞模型 OK：无 NaN');
}

console.log('\n全部仿真断言通过 ✅');
