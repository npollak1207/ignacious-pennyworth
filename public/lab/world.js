// Lab page for the 3D world (see world.html for the switches). Exposes window.__lab for scripted screenshots:
//   __lab.ready (promise), __lab.stage, __lab.bear, __lab.room, __lab.advance(seconds) steps the clock.
import { Stage, THREE, webglOK } from '../js/world/stage.js';

const q = new URLSearchParams(location.search);
const lab = (window.__lab = {});
lab.ready = (async () => {
  if (!webglOK()) throw new Error('no WebGL2');
  if (q.get('box')) document.body.classList.add('showbox');
  if (q.get('hud')) document.body.classList.add('hud');
  const stage = new Stage(document.getElementById('c'), { quality: q.get('quality') || 'high' });
  lab.stage = stage;

  const bearMod = await import('../js/world/bear3d.js').catch((e) => (console.warn('bear3d:', e.message), null));
  const roomMod = q.get('room') === '0' ? null : await import('../js/world/room3d.js').catch((e) => (console.warn('room3d:', e.message), null));

  let room = null;
  try {
    room = roomMod ? new roomMod.Room3D({ stage }) : q.get('room') === '0' ? null : placeholderRoom();
  } catch (e) {
    console.warn('room3d failed, using the placeholder:', e.message);
    room = placeholderRoom();
  }
  if (room) stage.add(room);
  stage.setRoomVisible(!!room);
  let bear;
  try {
    bear = bearMod ? new bearMod.Bear3D({ stage }) : placeholderBear();
  } catch (e) {
    console.warn('bear3d failed, using the placeholder:', e.message);
    bear = placeholderBear();
  }
  stage.add(bear);
  lab.bear = bear;
  lab.room = room;

  // A layout like the app's: the bear fills a box in the middle of a phone screen, or left of centre on a wide one.
  const place = () => {
    const W = innerWidth;
    const H = innerHeight;
    const rect = W < H ? { left: W * 0.08, top: H * 0.31, width: W * 0.84, height: H * 0.46 } : { left: W * 0.28, top: H * 0.18, width: H * 0.52, height: H * 0.62 };
    Object.assign(document.getElementById('box').style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    stage.frame({ rect });
  };
  addEventListener('resize', place);
  place();

  const sky = q.get('sky') || 'day';
  room?.setSky?.(sky);
  room?.setWeather?.(q.get('wx') || null, { temp: +(q.get('temp') || 40), units: 'F' });
  room?.setSeason?.(q.get('season') || null);
  room?.setKeepsakes?.(q.get('keepsakes') === 'all' ? ['one-week', 'one-month', 'hundred-days', 'one-year', 'fifty-memories'] : (q.get('keepsakes') || '').split(',').filter(Boolean));
  // ?photo=<url>: the opening night's brass frame on the shelf with that picture
  if (q.get('photo')) room?.setOpeningFrame?.({ url: q.get('photo'), aspect: +(q.get('aspect') || 0.75) });
  room?.setShelf?.(demoShelf(), 0);
  if (q.get('bedtime')) {
    room?.setBedtime?.(true);
    bear.setBedtime?.(true);
  }
  if (q.get('mood')) bear.setMood?.(q.get('mood'), 0);
  if (q.get('mode')) bear.setMode?.(q.get('mode'));
  if (q.get('outfit')) bear.setOutfit?.(q.get('outfit') === 'demo' ? (bearMod?.DEMO_OUTFIT || null) : JSON.parse(q.get('outfit')));
  if (q.get('act')) setTimeout(() => bear.act?.(q.get('act')), 400);
  if (q.get('look')) bear.lookAt?.(...q.get('look').split(',').map(Number));

  addEventListener('pointermove', (e) => lab.lookAtPoint(e.clientX, e.clientY));
  addEventListener('click', (e) => console.log('pick', JSON.stringify(stage.pick(e.clientX, e.clientY)?.type || null)));
  lab.lookAtPoint = (x, y) => {
    const head = bear.headAnchor?.();
    if (!head) return;
    const p = stage.project(head.getWorldPosition(new THREE.Vector3()));
    const r = stage.frameSpec.rect;
    bear.lookAt?.((x - p.x) / (r.width * 0.9), (y - p.y) / (r.height * 0.7));
  };
  // Deterministic stepping for screenshots: advance(seconds) runs the simulation in 1/60 s steps.
  lab.advance = (sec) => {
    stage.stop();
    let t = stage.clock.last;
    for (let i = 0; i < Math.round(sec * 60); i++) stage.step((t += 1000 / 60));
    return true;
  };
  const hud = document.getElementById('hud');
  setInterval(() => {
    const info = stage.renderer.info;
    hud.textContent = `${stage.quality} · ${info.render.calls} calls · ${(info.render.triangles / 1000).toFixed(0)}k tris · ${Math.round(1000 / ((stage._fps ||= 16)))} fps`;
  }, 500);
  let last = performance.now();
  stage.items.push({ update: (dt, now) => ((stage._fps = stage._fps * 0.9 + (now - last) * 0.1), (last = now)) });
  stage.start();
  return true;
})();

function placeholderBear() {
  const group = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.08, 8, 24), fur);
  body.position.y = 0.15;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 16), fur);
  head.position.y = 0.34;
  group.add(body, head);
  group.traverse((o) => (o.castShadow = true));
  return { group, kind: 'bear', headAnchor: () => head, update() {} };
}

function placeholderRoom() {
  const group = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0xc9ab86, roughness: 0.7 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), new THREE.MeshStandardMaterial({ color: 0xece3d6, roughness: 0.95 }));
  wall.position.set(0, 2, -1.4);
  const sun = new THREE.DirectionalLight(0xffe7c8, 2.2);
  sun.position.set(-1.5, 2.5, 1.5);
  sun.castShadow = true;
  group.add(floor, wall, sun, new THREE.HemisphereLight(0xfff4e6, 0x6b5340, 0.8));
  return { group, kind: 'room', update() {} };
}

function demoShelf() {
  return [
    { id: 'honey-countdown', name: 'Honey Countdown', state: 'new', icon: 'calendar', svg: null },
    { id: 'star-log', name: 'Star Log', state: 'live', icon: 'star', svg: null },
    { id: 'tea-timer', name: 'Tea Timer', state: 'building', icon: 'cup', svg: null },
  ];
}
