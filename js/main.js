// Turbo Rush — 3D 赛车游戏核心逻辑
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/* ============================== 常量配置 ============================== */
const TOTAL_LAPS = 3;
const ROAD_WIDTH = 22;          // 路面总宽（含两侧红白路肩）
const SAMPLES = 600;            // 赛道曲线采样数
const CAR_RADIUS = 3.4;         // 车辆碰撞半径（两车合计）
const PLAYER_COLOR = 0xe8302f;
const AI_COLORS = [0x2f7dff, 0x2fc96b, 0xff9d2f, 0x9b59ff, 0x17c3d6, 0xffe14d];

/* ============================== 基础工具 ============================== */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '--:--.--';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/* 程序化纹理：柏油路面 + 车道线 + 红白路肩 + 起点格线
   画布 X 轴 → 纹理 U → 道路纵向（一个周期 8m，平铺 repeatU 次）
   画布 Y 轴 → 纹理 V → 道路横向（22m） */
function makeRoadTexture() {
  const W = 512, H = 128;   // 8m 纵向周期 / 22m 横向
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  // 底色（柏油）
  g.fillStyle = '#3c3f44';
  g.fillRect(0, 0, W, H);

  // 沥青噪点与补丁
  for (let i = 0; i < 2600; i++) {
    const v = 45 + Math.random() * 45;
    g.fillStyle = `rgba(${v},${v},${v + 4},0.5)`;
    g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1);
  }
  g.fillStyle = 'rgba(20,20,22,0.4)';
  for (let i = 0; i < 10; i++) {
    g.fillRect(Math.random() * W, 14 + Math.random() * (H - 28), 8 + Math.random() * 26, 2 + Math.random() * 3);
  }

  // 左右红白路肩：2m ≈ 11.6px，纵向（X 向）每 1m=64px 红白交替
  const curbW = 12;
  const drawCurb = (y0, y1, flip) => {
    for (let x = 0; x < W; x += 64) {
      g.fillStyle = ((x / 64) % 2 === (flip ? 1 : 0)) ? '#d8402f' : '#e8e8e8';
      g.fillRect(x, y0, 64, y1 - y0);
    }
  };
  drawCurb(0, curbW, false);
  drawCurb(H - curbW, H, true);

  // 中央白色虚线：路面正中（y=64），沿纵向（X 向）1m 白 + 1.5m 空
  g.fillStyle = 'rgba(240,240,240,0.92)';
  for (let x = 0; x < W; x += 160) g.fillRect(x, 62, 64, 4);

  // 起点格线：横跨全宽（Y 向 0..H），黑白格每 2.75m，位于 U=0（X 0..8px）
  for (let y = 0; y < H; y += 16) {
    g.fillStyle = (y / 16) % 2 === 0 ? '#f2f2f2' : '#17181a';
    g.fillRect(0, y, 8, 16);
  }
  return c;
}

/* 程序化纹理：草地 */
function makeGrassTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#3f7a3a';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const v = 70 + Math.random() * 70;
    g.fillStyle = `rgba(${v * 0.6},${v},${v * 0.5},0.6)`;
    g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  return c;
}

function makeSmokeTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return c;
}

/* ============================== 渲染环境 ============================== */
const container = $('game');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ecbf2);
scene.fog = new THREE.Fog(0x8ecbf2, 320, 1150);

// 环境反射（让车身有光泽）
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 2000);
camera.position.set(0, 90, 260);

// 灯光
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x3a4a3a, 0.95));
const sun = new THREE.DirectionalLight(0xfff2cc, 1.7);
sun.position.set(80, 150, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -240; sun.shadow.camera.right = 240;
sun.shadow.camera.top = 240; sun.shadow.camera.bottom = -240;
sun.shadow.camera.far = 500;
sun.shadow.bias = -0.0005;
scene.add(sun);

/* ============================== 赛道 ============================== */
// 闭合路径点（x, z），整体缩放 1.3 得到约 900m 周长
const RAW_PATH = [
  [0, -150], [40, -195], [110, -190], [155, -140], [165, -70],
  [140, -10], [110, 45], [150, 100], [120, 160], [40, 175],
  [-30, 145], [-95, 150], [-150, 105], [-155, 30], [-110, -20],
  [-140, -80], [-110, -135], [-55, -145],
];
const path3 = RAW_PATH.map(([x, z]) => new THREE.Vector3(x * 1.3, 0, z * 1.3));
const trackCurve = new THREE.CatmullRomCurve3(path3, true, 'catmullrom', 0.5);
const trackLength = trackCurve.getLength();

// 采样点 / 切线 / 法线
const pts = [], tans = [], norms = [];
for (let i = 0; i <= SAMPLES; i++) {
  const u = i / SAMPLES;
  const p = trackCurve.getPointAt(u);
  const t = trackCurve.getTangentAt(u).normalize();
  pts.push(p);
  tans.push(t);
  norms.push(new THREE.Vector3(t.z, 0, -t.x).normalize());
}

// 曲率表（用于 AI 减速与锥桶摆放）
const curv = [];
for (let i = 0; i < SAMPLES; i++) {
  const a = tans[i], b = tans[(i + 1) % SAMPLES];
  curv.push(a.angleTo(b) * SAMPLES / trackLength);
}

// 道路带状网格
const halfW = ROAD_WIDTH / 2;
const segCount = SAMPLES;
const posArr = new Float32Array((segCount + 1) * 2 * 3);
const uvArr = new Float32Array((segCount + 1) * 2 * 2);
const idxArr = [];
const repeatU = Math.round(trackLength / 8);
for (let i = 0; i <= segCount; i++) {
  const p = pts[i], n = norms[i];
  const li = i * 2, ri = i * 2 + 1;
  posArr[li * 3] = p.x + n.x * halfW; posArr[li * 3 + 1] = 0.02; posArr[li * 3 + 2] = p.z + n.z * halfW;
  posArr[ri * 3] = p.x - n.x * halfW; posArr[ri * 3 + 1] = 0.02; posArr[ri * 3 + 2] = p.z - n.z * halfW;
  const u = (i / segCount) * repeatU;
  uvArr[li * 2] = u; uvArr[li * 2 + 1] = 0;
  uvArr[ri * 2] = u; uvArr[ri * 2 + 1] = 1;
  if (i < segCount) {
    const a = li, b = ri, c = li + 2, d = ri + 2;
    idxArr.push(a, b, c, b, d, c);
  }
}
const roadGeo = new THREE.BufferGeometry();
roadGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
roadGeo.setIndex(idxArr);
roadGeo.computeVertexNormals();

const roadTex = new THREE.CanvasTexture(makeRoadTexture());
roadTex.wrapS = THREE.RepeatWrapping;
roadTex.colorSpace = THREE.SRGBColorSpace;
roadTex.anisotropy = 8;

const roadMesh = new THREE.Mesh(roadGeo, new THREE.MeshStandardMaterial({
  map: roadTex, roughness: 0.94, metalness: 0.02,
}));
roadMesh.receiveShadow = true;
scene.add(roadMesh);

// 草地地面
const grassTex = new THREE.CanvasTexture(makeGrassTexture());
grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
grassTex.repeat.set(90, 90);
grassTex.colorSpace = THREE.SRGBColorSpace;
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1600, 1600),
  new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.05;
ground.receiveShadow = true;
scene.add(ground);

// 最近采样点搜索
function nearestIndex(x, z) {
  let best = 0, bd = Infinity;
  for (let i = 0; i <= SAMPLES; i++) {
    const dx = pts[i].x - x, dz = pts[i].z - z;
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
// 侧向偏移（正 = 法线方向）
function sideOffset(x, z) {
  const i = nearestIndex(x, z);
  const dx = x - pts[i].x, dz = z - pts[i].z;
  const n = norms[i];
  return dx * n.x + dz * n.z;
}

/* ============================== 装饰 ============================== */
// 树木（InstancedMesh）
const TREE_N = 130;
const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 2.4, 6);
trunkGeo.translate(0, 1.2, 0);          // 树干底部落在地面
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 });
const leafGeo = new THREE.ConeGeometry(2.3, 4.6, 7);
leafGeo.translate(0, 2.9, 0);            // 树冠悬于树干之上
const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f7a33, roughness: 0.9 });
const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, TREE_N);
const leafInst = new THREE.InstancedMesh(leafGeo, leafMat, TREE_N);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v3 = new THREE.Vector3();
let treeN = 0;
for (let tries = 0; tries < 2000 && treeN < TREE_N; tries++) {
  const x = (Math.random() * 2 - 1) * 300, z = (Math.random() * 2 - 1) * 300;
  const i = nearestIndex(x, z);
  const dx = x - pts[i].x, dz = z - pts[i].z;
  if (dx * dx + dz * dz < 48 * 48) continue; // 远离赛道
  const sc = 0.8 + Math.random() * 1.4;
  m4.compose(v3.set(x, 0, z), q, s.set(sc, sc, sc));
  trunkInst.setMatrixAt(treeN, m4);
  leafInst.setMatrixAt(treeN, m4);
  treeN++;
}
trunkInst.count = leafInst.count = treeN;
trunkInst.castShadow = leafInst.castShadow = true;
scene.add(trunkInst, leafInst);

// 弯道锥桶（InstancedMesh）
const coneGeo = new THREE.ConeGeometry(0.34, 0.85, 8);
const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6 });
const coneWhite = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.6 });
const coneInst = new THREE.InstancedMesh(coneGeo, coneMat, 240);
const coneInstW = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32, 0.36, 0.16, 8), coneWhite, 240);
let coneN = 0;
for (let i = 0; i < SAMPLES; i += 3) {
  if (curv[i] < 0.010) continue;
  if ((i * 7) % 13 === 0) continue; // 随机稀疏
  for (const side of [1, -1]) {
    if (coneN >= 240) break;
    const p = pts[i], n = norms[i];
    const off = halfW + 2.6;
    m4.compose(v3.set(p.x + n.x * off * side, 0.42, p.z + n.z * off * side), q, s.set(1, 1, 1));
    coneInst.setMatrixAt(coneN, m4);
    m4.compose(v3.set(p.x + n.x * off * side, 0.07, p.z + n.z * off * side), q, s.set(1, 1, 1));
    coneInstW.setMatrixAt(coneN, m4);
    coneN++;
  }
}
coneInst.count = coneInstW.count = coneN;
scene.add(coneInst, coneInstW);

// 起点拱门
const startP = pts[0], startN = norms[0];
const archMat = new THREE.MeshStandardMaterial({ color: 0x22262e, metalness: 0.6, roughness: 0.4 });
const archBeam = new THREE.MeshStandardMaterial({ color: 0xe8302f, roughness: 0.5 });
{
  const off = halfW + 4;
  for (const side of [1, -1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9, 1.4), archMat);
    col.position.set(startP.x + startN.x * off * side, 4.5, startP.z + startN.z * off * side);
    col.castShadow = true;
    scene.add(col);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry((halfW + 8) * 2, 1.3, 1.4), archBeam);
  beam.position.set(startP.x, 8.6, startP.z);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), startN);
  beam.castShadow = true;
  scene.add(beam);
}

/* ============================== 车辆模型 ============================== */
function makeCar(color) {
  const g = new THREE.Group();
  const bodyGroup = new THREE.Group();   // 车身部件（用于姿态倾斜）
  g.add(bodyGroup);
  const bodyMat = new THREE.MeshStandardMaterial({ color, metalness: 0.72, roughness: 0.32 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.5, roughness: 0.5 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xbfe8ff, metalness: 0.9, roughness: 0.08 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.62, 4.35), bodyMat);
  body.position.y = 0.52; body.castShadow = true; bodyGroup.add(body);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.4, 1.1), bodyMat);
  nose.position.set(0, 0.42, 2.35); nose.castShadow = true; bodyGroup.add(nose);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.55, 2.0), glassMat);
  cabin.position.set(0, 1.06, -0.15); bodyGroup.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 2.1), bodyMat);
  roof.position.set(0, 1.35, -0.15); roof.castShadow = true; bodyGroup.add(roof);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 0.7), darkMat);
  wing.position.set(0, 1.25, -2.1); bodyGroup.add(wing);
  const wingSide = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.5), darkMat);
  wingSide.position.set(0, 1.05, -2.1); bodyGroup.add(wingSide);

  // 轮子
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.34, 14);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.85 });
  const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.36, 8);
  const hubMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dd, metalness: 0.8, roughness: 0.3 });

  const makeWheel = () => {
    const wg = new THREE.Group();
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wg.add(wheel);
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(hub);
    wg.castShadow = true;
    return wg;
  };

  const front = new THREE.Group();
  const rear = [];
  const wheelPos = [[1.08, -1.5], [-1.08, -1.5], [1.08, 1.5], [-1.08, 1.5]];
  for (const [wx, wz] of wheelPos) {
    const wg = makeWheel();
    wg.position.set(wx, 0.36, wz);
    if (wz > 0) front.add(wg); else { g.add(wg); rear.push(wg); }
  }
  g.add(front);

  // 车灯
  const lightMat = new THREE.MeshStandardMaterial({ color: 0xfff7c0, emissive: 0xfff3a0, emissiveIntensity: 0.8 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff3322, emissive: 0xff2211, emissiveIntensity: 0.9 });
  for (const sx of [1, -1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), lightMat);
    hl.position.set(sx * 0.72, 0.52, 2.9);
    bodyGroup.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.08), tailMat);
    tl.position.set(sx * 0.66, 0.62, -2.2);
    bodyGroup.add(tl);
  }
  return { group: g, front, rear, body: bodyGroup };
}

/* ============================== 玩家 ============================== */
const player = {
  car: makeCar(PLAYER_COLOR),
  x: 0, z: 0, yaw: 0, speed: 0,
  steer: 0,           // 平滑后的转向输入
  slip: 0,            // 视觉漂移角
  resetIndex: 0,
};
scene.add(player.car.group);

const PHYS = {
  engine: 34,         // 引擎加速度 m/s^2
  brake: 55,
  reverseMax: -14,
  maxSpeed: 66,       // ≈ 238 km/h
  drag: 0.0065,
  roll: 0.55,
  turnRate: 2.3,
  handbrakeDecay: 1.7,
};

function resetPlayer() {
  player.x = pts[0].x;
  player.z = pts[0].z;
  player.speed = 0;
  player.steer = 0;
  player.yaw = Math.atan2(tans[0].x, tans[0].z);
  player.car.group.position.set(player.x, 0, player.z);
  player.car.group.rotation.set(0, player.yaw, 0);
  player.car.body.rotation.set(0, 0, 0);
  player.car.front.rotation.y = 0;
  // 复位到起点 = 重新开始当前圈：里程与当前圈计时一并重置，防止刷里程作弊
  playerProgress = 0;
  lastPathIdx = 0;
  lapStart = elapsed;
}

/* ============================== AI 车辆 ============================== */
const ais = [];
AI_COLORS.forEach((color, i) => {
  const car = makeCar(color);
  scene.add(car.group);
  const base = 40 + Math.random() * 10;        // 直线基础速度 m/s
  ais.push({
    car,
    t: (i + 1) * 0.006,                          // 发车错位
    speed: 30,
    x: 0, z: 0, yaw: 0,
    bumpT: 0,                                     // 碰撞冷却
    base,
    min: 24 + Math.random() * 6,
    lane: [6.5, -6.5, 0, 6.5, -6.5, 0][i],
    color,
  });
});

function updateAI(ai, dt) {
  // 预采样线性插值定位（避免每帧曲线求值）
  const f = ai.t * SAMPLES;
  const i0 = Math.floor(f) % SAMPLES;
  const i1 = (i0 + 1) % SAMPLES;
  const frac = f - Math.floor(f);
  const px = pts[i0].x + (pts[i1].x - pts[i0].x) * frac;
  const pz = pts[i0].z + (pts[i1].z - pts[i0].z) * frac;
  const tx = tans[i0].x + (tans[i1].x - tans[i0].x) * frac;
  const tz = tans[i0].z + (tans[i1].z - tans[i0].z) * frac;
  const nx = norms[i0].x + (norms[i1].x - norms[i0].x) * frac;
  const nz = norms[i0].z + (norms[i1].z - norms[i0].z) * frac;

  // 期望速度：根据曲率
  let target = clamp(ai.base - curv[i0] * 2600, ai.min, ai.base);
  // 碰撞冷却期让行
  if (ai.bumpT > 0) {
    ai.bumpT -= dt;
    target *= 0.45;
  }

  // 前方车辆检测（按弧长差）
  for (const other of ais) {
    if (other === ai) continue;
    let d = (other.t - ai.t + 1) % 1;
    if (d < 0.012) target *= 0.55;
  }
  // 玩家在正前方且逼近
  {
    const pidx = nearestIndex(player.x, player.z);
    const pt = pidx / SAMPLES;
    let d = (pt - ai.t + 1) % 1;
    if (d < 0.028) target *= 0.4;
  }
  // 草地减速（双侧判定，防御性）
  if (Math.abs(sideOffset(ai.x, ai.z)) > halfW) target *= 0.35;

  ai.speed = lerp(ai.speed, target, 1 - Math.exp(-1.6 * dt));
  ai.t = (ai.t + ai.speed * dt / trackLength) % 1;

  ai.x = px + nx * ai.lane;
  ai.z = pz + nz * ai.lane;
  ai.yaw = Math.atan2(tx, tz);
  ai.car.group.position.set(ai.x, 0, ai.z);
  ai.car.group.rotation.set(0, ai.yaw, 0);
}

/* ============================== 碰撞 ============================== */
function collideCars(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const d2 = dx * dx + dz * dz;
  const r = CAR_RADIUS;
  if (d2 >= r * r) return;
  const d = Math.sqrt(d2) || 0.001;
  const nx = dx / d, nz = dz / d;
  const overlap = (r - d) / 2;
  a.x -= nx * overlap; a.z -= nz * overlap;
  b.x += nx * overlap; b.z += nz * overlap;

  // 速度沿法线弹性交换（等质量）
  const ax = Math.sin(a.yaw) * a.speed, az = Math.cos(a.yaw) * a.speed;
  const bx = Math.sin(b.yaw) * b.speed, bz = Math.cos(b.yaw) * b.speed;
  const van = ax * nx + az * nz, vbn = bx * nx + bz * nz;
  const newVan = vbn * 0.85, newVbn = van * 0.85;
  const afx = ax + (newVan - van) * nx, afz = az + (newVan - van) * nz;
  const bfx = bx + (newVbn - vbn) * nx, bfz = bz + (newVbn - vbn) * nz;
  a.speed = Math.hypot(afx, afz);
  a.yaw = Math.atan2(afx, afz);
  b.speed = Math.hypot(bfx, bfz);
  b.yaw = Math.atan2(bfx, bfz);

  // AI 碰撞响应：AI 位置由 ai.t 决定，直接改 x/z 会被下一帧覆盖，
  // 因此改为减速 + 沿赛道后移 + 冷却期让行（bumpT）
  for (const car of [a, b]) {
    if (car.t !== undefined) {
      car.bumpT = 0.6;
      car.speed = Math.min(car.speed, 12);
      car.t = (car.t - 0.003 + 1) % 1;
    }
  }

  bumpSound(0.5, 0.15);   // 音效带冷却，避免持续顶撞时每帧刷噪声
}

/* ============================== 粒子（轮胎烟 / 扬尘） ============================== */
const smokeTex = new THREE.CanvasTexture(makeSmokeTexture());
smokeTex.colorSpace = THREE.SRGBColorSpace;
const smokeMat = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false });
const particles = [];
for (let i = 0; i < 42; i++) {
  const sp = new THREE.Sprite(smokeMat.clone());
  sp.visible = false;
  scene.add(sp);
  particles.push({ sp, life: 0, max: 0, vx: 0, vz: 0, grow: 0 });
}
let pIdx = 0;
function spawnSmoke(x, z, vx, vz, gray) {
  const p = particles[pIdx++ % particles.length];
  p.sp.visible = true;
  p.sp.position.set(x + (Math.random() - 0.5), 0.25, z + (Math.random() - 0.5));
  p.sp.material.color.set(gray ? 0xcfc4b4 : 0xd8d8d8);
  p.life = 0;
  p.max = 0.55 + Math.random() * 0.35;
  p.vx = vx + (Math.random() - 0.5) * 2;
  p.vz = vz + (Math.random() - 0.5) * 2;
  p.grow = 2.4 + Math.random() * 2;
}
function updateSmoke(dt) {
  for (const p of particles) {
    if (!p.sp.visible) continue;
    p.life += dt;
    if (p.life >= p.max) { p.sp.visible = false; continue; }
    const k = p.life / p.max;
    const sc = 0.6 + p.grow * p.life;
    p.sp.scale.set(sc, sc, 1);
    p.sp.material.opacity = (1 - k) * 0.55;
    p.sp.position.x += p.vx * dt;
    p.sp.position.z += p.vz * dt;
    p.sp.position.y += dt * 0.8;
  }
}

/* ============================== 音频 ============================== */
let audioCtx = null, engineOsc = null, engineOsc2 = null, engineGain = null, engineFilter = null;
let muted = false, bumpGain = null;

function initAudio() {
  if (audioCtx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = new AC();
  const ctx = audioCtx;
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;
  engineFilter = ctx.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 400;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 50;
  engineOsc2 = ctx.createOscillator();
  engineOsc2.type = 'square';
  engineOsc2.frequency.value = 25;
  const g2 = ctx.createGain();
  g2.gain.value = 0.4;
  engineOsc.connect(engineGain);
  engineOsc2.connect(g2).connect(engineGain);
  engineGain.connect(engineFilter).connect(master).connect(ctx.destination);
  engineOsc.start();
  engineOsc2.start();

  bumpGain = ctx.createGain();
  bumpGain.gain.value = 0;
  const bumpFilter = ctx.createBiquadFilter();
  bumpFilter.type = 'lowpass';
  bumpFilter.frequency.value = 500;
  bumpGain.connect(bumpFilter).connect(master);
}

function updateEngineSound(dt) {
  if (!audioCtx || muted) return;
  const s = Math.abs(player.speed);
  const f = 46 + s * 2.6 + (keys['KeyW'] ? 14 : 0);
  engineOsc.frequency.setTargetAtTime(f, audioCtx.currentTime, 0.08);
  engineOsc2.frequency.setTargetAtTime(f * 0.5, audioCtx.currentTime, 0.08);
  engineGain.gain.setTargetAtTime(0.05 + (s / PHYS.maxSpeed) * 0.09 + (keys['KeyW'] ? 0.02 : 0), audioCtx.currentTime, 0.1);
}

let lastBumpAt = 0;
function bumpSound(strength, cooldown = 0) {
  if (!audioCtx || muted) return;
  const now = performance.now();
  if (cooldown > 0 && now - lastBumpAt < cooldown * 1000) return;
  lastBumpAt = now;
  const ctx = audioCtx;
  const dur = 0.12;
  const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  bumpGain.gain.setValueAtTime(strength, ctx.currentTime);
  bumpGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  src.connect(bumpGain);
  src.start();
}

function beep(freq, dur, vol = 0.25, when = 0) {
  if (!audioCtx || muted) return;
  const ctx = audioCtx;
  const t0 = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/* ============================== 输入 ============================== */
const keys = {};
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  if (e.code === 'KeyR' && !e.repeat && state === 'racing') resetPlayer();
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyC' && state !== 'menu') cameraMode = cameraMode === 'chase' ? 'hood' : 'chase';
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

function toggleMute() {
  muted = !muted;
  if (audioCtx && engineGain) engineGain.gain.value = muted ? 0 : 0.08;
}

/* ============================== 游戏状态 ============================== */
let state = 'menu';   // menu | countdown | racing | finished
let lap = 1, lapStart = 0, lastLapTime = 0;
let bestLap = Infinity, totalTime = 0, finishedAt = 0;
let countdown = 0, countT = 0, cameraMode = 'chase', menuT = 0, lastLapWarned = false;

function startRace() {
  $('menu').classList.add('hidden');
  $('hud').style.display = 'block';
  initAudio();
  if (audioCtx) audioCtx.resume();
  resetAll();
  state = 'countdown';
  countdown = 3;
  countT = 0;
  showCenter(`3`, true);
}

function resetAll() {
  resetPlayer();
  ais.forEach((ai, i) => {
    ai.t = (i + 1) * 0.006;
    ai.speed = 26;
    ai.bumpT = 0;
  });
  lap = 1; lapStart = 0; lastLapTime = 0;
  bestLap = Infinity; totalTime = 0; elapsed = 0; lastLapWarned = false;
  playerProgress = 0; lastPathIdx = 0;
  $('lap').textContent = `${lap} / ${TOTAL_LAPS}`;
  $('lap-time').textContent = '0:00.00';
  $('best-time').textContent = '--:--.--';
  $('total-time').textContent = '0:00.00';
}

function showCenter(text, big = false) {
  const el = $('msg-center');
  el.textContent = text;
  el.style.fontSize = big ? '64px' : '30px';
  el.style.opacity = 1;
  clearTimeout(showCenter._t);
  showCenter._t = setTimeout(() => { el.style.opacity = 0; }, big ? 700 : 1200);
}

/* ============================== 主循环 ============================== */
const clock = new THREE.Clock();
let elapsed = 0;

function updatePlayer(dt) {
  if (state !== 'racing') {
    player.car.front.rotation.y = 0;
    return;
  }
  const tS = keys['KeyW'] || keys['ArrowUp'] ? 1 : 0;
  const tB = keys['KeyS'] || keys['ArrowDown'] ? 1 : 0;
  const steerIn = (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) - (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0);
  const hb = keys['Space'] && Math.abs(player.speed) > 6;

  player.steer = lerp(player.steer, steerIn, 1 - Math.exp(-9 * dt));
  const absS = Math.abs(player.speed);

  // 纵向
  if (tS) player.speed += PHYS.engine * dt;
  if (tB) {
    if (player.speed > 0.5) player.speed -= PHYS.brake * dt;
    else player.speed -= PHYS.engine * 0.55 * dt;   // 倒车
  } else if (!tS) {
    player.speed -= PHYS.roll * dt * Math.sign(player.speed);
  }
  player.speed -= PHYS.drag * player.speed * absS * dt;
  if (hb) player.speed -= PHYS.handbrakeDecay * dt * Math.sign(player.speed);
  player.speed = clamp(player.speed, PHYS.reverseMax, PHYS.maxSpeed);

  // 转向（速度相关）
  const speedFactor = Math.min(1, absS / 13);
  const steerMul = hb ? 1.75 : 1;
  player.yaw += player.steer * PHYS.turnRate * speedFactor * steerMul * Math.sign(player.speed || 1) * dt;

  // 位置
  player.x += Math.sin(player.yaw) * player.speed * dt;
  player.z += Math.cos(player.yaw) * player.speed * dt;

  // 草地处理：一旦开出路面（含路肩）即减速，并软性拉回路面边缘
  const gIdx = nearestIndex(player.x, player.z);
  const side = (player.x - pts[gIdx].x) * norms[gIdx].x + (player.z - pts[gIdx].z) * norms[gIdx].z;
  const inGrass = Math.abs(side) > halfW + 2;
  if (inGrass) {
    player.speed *= (1 - 1.1 * dt);
    const n = norms[gIdx], p = pts[gIdx];
    const pull = 1 - Math.exp(-1.4 * dt);
    const targetX = p.x + n.x * (halfW + 1) * Math.sign(side);
    const targetZ = p.z + n.z * (halfW + 1) * Math.sign(side);
    player.x = lerp(player.x, targetX, pull);
    player.z = lerp(player.z, targetZ, pull);
    if (Math.random() < 0.5) spawnSmoke(player.x, player.z, -Math.sin(player.yaw) * 2, -Math.cos(player.yaw) * 2, true);
  }
  if (hb && absS > 12) {
    const bz = Math.cos(player.yaw), bx = Math.sin(player.yaw);
    spawnSmoke(player.x - bx * 1.6, player.z - bz * 1.6, -bx * 3, -bz * 3, false);
  }

  // 视觉姿态
  const g = player.car.group;
  g.position.set(player.x, 0, player.z);
  g.rotation.y = player.yaw;
  player.car.front.rotation.y = player.steer * 0.32;
  const drift = hb ? player.steer * 0.28 : player.steer * 0.06 * speedFactor;
  player.car.body.rotation.z = -drift;
  player.car.body.rotation.x = tS ? -0.025 : tB ? 0.03 : 0;
  // 车轮滚动
  const spin = player.speed * dt / 0.36;
  for (const wg of player.car.rear) wg.rotation.x -= spin;
  for (const wg of player.car.front.children) wg.rotation.x -= spin;
}

/* ============================== 圈数 / 计时（弧长计圈，免疫倒车刷圈） ============================== */
let playerProgress = 0;   // 沿赛道累计前进弧长（倒车会回退，不会反向刷圈）
let lastPathIdx = 0;      // 上一帧最近采样点索引

function updateLap(dt) {
  if (state !== 'racing') return;
  elapsed += dt;

  // 由最近采样点索引计算沿赛道前进的弧长增量
  const idx = nearestIndex(player.x, player.z);
  let d = (idx - lastPathIdx + SAMPLES) % SAMPLES;
  if (d > SAMPLES / 2) d -= SAMPLES;              // 反向时为负
  playerProgress = Math.max(0, playerProgress + (d / SAMPLES) * trackLength);
  lastPathIdx = idx;

  // 是否完成当前圈
  if (playerProgress >= lap * trackLength) {
    lastLapTime = elapsed - lapStart;
    lapStart = elapsed;
    if (lap >= TOTAL_LAPS) {
      finishedAt = elapsed;
      state = 'finished';
      showResult();
      return;
    }
    lap++;
    $('lap').textContent = `${lap} / ${TOTAL_LAPS}`;
    if (lastLapTime < bestLap) {
      bestLap = lastLapTime;
      $('best-time').textContent = fmtTime(bestLap);
      showCenter('最佳圈速!', true);
    } else {
      showCenter(`第 ${lap - 1} 圈 ${fmtTime(lastLapTime)}`, false);
    }
  }
  if (lap === TOTAL_LAPS && !lastLapWarned) {
    lastLapWarned = true;
    showCenter('最后一圈!', true);
  }
}

function showResult() {
  totalTime = finishedAt;
  $('result-stats').innerHTML = `
    总时间 <b>${fmtTime(totalTime)}</b><br/>
    最佳圈速 <b>${fmtTime(bestLap)}</b><br/>
    平均圈速 <b>${fmtTime(totalTime / TOTAL_LAPS)}</b>
  `;
  $('result').classList.remove('hidden');
  beep(880, 0.15); beep(1174, 0.15, 0.25, 0.18); beep(1568, 0.4, 0.3, 0.36);
}

/* 相机 */
const camPos = new THREE.Vector3(0, 90, 260);
const camLook = new THREE.Vector3();
function updateCamera(dt) {
  if (state === 'menu') {
    menuT += dt;
    const a = menuT * 0.12;
    camPos.set(Math.sin(a) * 240, 120, Math.cos(a) * 240);
    camLook.set(0, 0, 0);
    camera.position.lerp(camPos, 1 - Math.exp(-1.5 * dt));
    camera.lookAt(camLook);
    camera.fov = lerp(camera.fov, 62, 0.05);
    camera.updateProjectionMatrix();
    return;
  }
  const yaw = player.yaw;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const speedK = Math.min(1, Math.abs(player.speed) / PHYS.maxSpeed);

  let tx, ty, tz, lx, ly, lz;
  if (cameraMode === 'chase') {
    const lat = player.steer * speedK * 2.4;
    tx = player.x - fx * 9.5 + rx * lat;
    tz = player.z - fz * 9.5 + rz * lat;
    ty = 4.4;
    lx = player.x + fx * 7;
    lz = player.z + fz * 7;
    ly = 1.3;
  } else {
    tx = player.x + fx * 0.55;
    tz = player.z + fz * 0.55;
    ty = 1.2;
    lx = player.x + fx * 60;
    lz = player.z + fz * 60;
    ly = 1.15;
  }
  const k = 1 - Math.exp(-(cameraMode === 'chase' ? 5.5 : 14) * dt);
  camPos.set(lerp(camPos.x, tx, k), lerp(camPos.y, ty, k), lerp(camPos.z, tz, k));
  camLook.set(lerp(camLook.x, lx, k), lerp(camLook.y, ly, k), lerp(camLook.z, lz, k));
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  camera.fov = lerp(camera.fov, 66 + speedK * 14 + (cameraMode === 'hood' ? 8 : 0), 0.06);
  camera.updateProjectionMatrix();
}

/* HUD */
function updateHUD() {
  $('speed-num').textContent = Math.round(Math.abs(player.speed) * 3.6);
  if (state === 'racing') {
    $('lap-time').textContent = fmtTime(elapsed - lapStart);
    $('total-time').textContent = fmtTime(elapsed);
  }
}

/* 倒计时 */
function updateCountdown(dt) {
  if (state !== 'countdown') return;
  countT += dt;
  if (countT >= 1) {
    countT = 0;
    countdown--;
    if (countdown > 0) {
      beep(440, 0.18);
      showCenter(String(countdown), true);
    } else {
      beep(880, 0.45);
      showCenter('GO!', true);
      state = 'racing';
      lapStart = elapsed = 0;
    }
  }
}

/* 主帧 */
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  updateCountdown(dt);
  updatePlayer(dt);
  // 菜单时 AI 巡航作为开场画面；倒计时与结算时冻结（避免抢跑）
  if (state === 'racing' || state === 'menu') {
    for (const ai of ais) updateAI(ai, dt);
  }
  if (state === 'racing') {
    for (const ai of ais) collideCars(player, ai);
    for (let i = 0; i < ais.length; i++)
      for (let j = i + 1; j < ais.length; j++)
        collideCars(ais[i], ais[j]);
    updateLap(dt);
  }
  updateSmoke(dt);
  updateCamera(dt);
  updateHUD();
  updateEngineSound(dt);

  renderer.render(scene, camera);
}

/* ============================== 事件绑定 ============================== */
$('start-btn').addEventListener('click', startRace);
$('restart-btn').addEventListener('click', () => {
  $('result').classList.add('hidden');
  startRace();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* 启动 */
resetPlayer();
animate();
