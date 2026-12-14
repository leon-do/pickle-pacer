(() => {
  'use strict';

  const canvas = document.getElementById('jar');
  const ctx = canvas.getContext('2d');
  const counterEl = document.getElementById('counter');
  const hintEl = document.getElementById('hint');

  // ---------- Config ----------
  const GRAVITY = 1000;        // px/s^2 at full tilt (lower = slower drop)
  const SUBSTEPS = 4;          // physics substeps per frame
  const SOLVER_ITERS = 3;      // collision passes per substep
  const RESTITUTION = 0.25;    // bounciness
  const WALL_FRICTION = 0.985; // tangential damping on wall contact
  const AIR_DAMPING = 0.997;  // drag; caps fall speed so pickles drift down
  const CONTACT_DAMPING = 0.99; // settles piles
  const PICKLE_SCALE = 0.26;   // pickle size as a fraction of the screen's short side
  const JAR_FILL = 0.5;        // max fraction of the screen pickles cover; beyond this they shrink

  // The pickle art sits in the middle of a 1000x800 transparent PNG.
  // Crop to its bounding box so the drawn size matches the collider.
  const SRC = { x: 258, y: 180, w: 483, h: 440 };

  const img = new Image();
  img.src = 'pickle.png';

  // ---------- State ----------
  let W = 0, H = 0, dpr = 1;
  let size = 80;   // drawn pickle box size (px)
  let radius = 32; // collision radius (px)
  let baseSize = 80; // full pickle size for this screen; pickles shrink below it as the jar fills
  // Counter persists across reloads via localStorage.
  const STORAGE_KEY = 'pickle-jar-count';
  function loadCount() {
    try {
      const n = parseInt(localStorage.getItem(STORAGE_KEY), 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch { return 0; } // storage blocked (e.g. some private modes)
  }
  function saveCount() {
    try { localStorage.setItem(STORAGE_KEY, String(count)); } catch {}
  }
  let count = loadCount();
  const pickles = [];

  // Gravity direction in screen space (unit-ish). Defaults to straight down.
  const gravity = { x: 0, y: 1 };
  const targetGravity = { x: 0, y: 1 };

  // ---------- Layout ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    baseSize = Math.min(W, H) * PICKLE_SCALE;
    size = targetSize();
    radius = size * 0.42;
    for (const p of pickles) clampToBounds(p);
  }
  window.addEventListener('resize', resize);
  resize();

  counterEl.textContent = count;

  // ---------- Pickles ----------
  function spawnPickle(x, y) {
    pickles.push({
      x: Math.min(Math.max(x, radius), W - radius),
      y: Math.min(Math.max(y, radius), H - radius),
      vx: (Math.random() - 0.5) * 120,
      vy: 0,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 6,
      scale: 0.2, // pops in
      fade: 1,
      born: performance.now(),
    });
  }

  // No cap: once the pickles would cover more than JAR_FILL of the screen,
  // every pickle shrinks so they all still fit.
  function targetSize() {
    let inJar = 0;
    for (const p of pickles) if (!p.popped) inJar++;
    if (inJar === 0) return baseSize;
    const fitRadius = Math.sqrt((W * H * JAR_FILL) / (inJar * Math.PI));
    return Math.min(baseSize, fitRadius / 0.42);
  }

  // Ease toward the target so pickles shrink/grow smoothly instead of popping.
  function updateSize(dt) {
    size += (targetSize() - size) * (1 - Math.exp(-dt * 4));
    radius = size * 0.42;
  }

  // Tapping: bump the counter and drop a pickle where you tapped.
  function addPickle(x, y) {
    count++;
    saveCount();
    counterEl.textContent = count;
    counterEl.classList.add('bump');
    setTimeout(() => counterEl.classList.remove('bump'), 90);
    spawnPickle(x, y);
  }

  // On load: rain the saved pickles back into the jar over ~1.5s.
  let refillTimer = null;
  function refillJar(n) {
    let remaining = n;
    const perTick = Math.max(1, Math.ceil(remaining / 50));
    refillTimer = setInterval(() => {
      for (let i = 0; i < perTick && remaining > 0; i++, remaining--) {
        spawnPickle(radius + Math.random() * (W - 2 * radius), radius + Math.random() * radius);
      }
      if (remaining <= 0) stopRefill();
    }, 30);
  }
  function stopRefill() {
    clearInterval(refillTimer);
    refillTimer = null;
  }
  if (count > 0) refillJar(count);

  // Find the top-most pickle under a point (last drawn = on top).
  // Brand-new pickles are still under your finger, so they can't be popped
  // right away; otherwise rapid tapping would undo itself.
  const POP_GRACE_MS = 500;
  function pickleAt(x, y) {
    const now = performance.now();
    for (let i = pickles.length - 1; i >= 0; i--) {
      const p = pickles[i];
      if (p.popped || now - p.born < POP_GRACE_MS) continue;
      const r = radius * p.scale;
      if ((p.x - x) ** 2 + (p.y - y) ** 2 <= r * r) return p;
    }
    return null;
  }

  // Tapping a pickle pops it out of the jar and takes one off the count.
  function removePickle(p) {
    p.popped = true;
    count = Math.max(0, count - 1);
    saveCount();
    counterEl.textContent = count;
  }

  function tapAt(x, y) {
    hintEl.classList.add('hidden'); // instructions fade out on the first tap
    const hit = pickleAt(x, y);
    if (hit) removePickle(hit);
    else addPickle(x, y);
  }

  // ---------- Gestures: tap vs. swipe-down-to-refresh ----------
  // A touch only counts as a tap if the finger barely moves; a long downward
  // swipe reloads the page (the jar refills from localStorage).
  const TAP_SLOP = 12;      // px of movement still treated as a tap
  const PULL_REFRESH = 140; // px of downward swipe needed to refresh
  const pullEl = document.getElementById('pull');
  const touches = new Map();

  function showPull(dy) {
    const t = Math.min(1, dy / PULL_REFRESH);
    pullEl.style.opacity = t;
    pullEl.style.transform = `translate(-50%, ${t * 60 - 50}px) rotate(${t * 180}deg)`;
    pullEl.classList.toggle('ready', t >= 1);
  }
  function hidePull() {
    pullEl.style.opacity = 0;
    pullEl.style.transform = 'translate(-50%, -50px)';
    pullEl.classList.remove('ready');
  }

  window.addEventListener('pointerdown', e => {
    e.preventDefault();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
  }, { passive: false });

  window.addEventListener('pointermove', e => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (!t.moved && Math.hypot(dx, dy) > TAP_SLOP) t.moved = true;
    if (t.moved && touches.size === 1) {
      if (dy > Math.abs(dx)) showPull(dy); else hidePull();
    }
  });

  window.addEventListener('pointerup', e => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    touches.delete(e.pointerId);
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (!t.moved) {
      tapAt(t.x, t.y);
    } else if (dy >= PULL_REFRESH && dy > Math.abs(dx)) {
      pullEl.classList.add('spinning');
      location.reload();
      return;
    }
    if (touches.size === 0) hidePull();
  });

  window.addEventListener('pointercancel', e => {
    touches.delete(e.pointerId);
    if (touches.size === 0) hidePull();
  });

  // Block iOS double-tap zoom / long-press menus.
  window.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  window.addEventListener('contextmenu', e => e.preventDefault());

  // ---------- Tilt ----------
  function screenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') {
      return screen.orientation.angle;
    }
    return typeof window.orientation === 'number' ? window.orientation : 0;
  }

  function onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;

    const b = e.beta * Math.PI / 180;
    const g = e.gamma * Math.PI / 180;

    // World "down" expressed in the device's frame (from the W3C Z-X'-Y''
    // Euler angles), using screen conventions: +x right, +y toward the bottom.
    const dx = Math.cos(b) * Math.sin(g);
    const dy = Math.sin(b);

    // Account for the screen being rotated into landscape.
    const t = screenAngle() * Math.PI / 180;
    targetGravity.x = dx * Math.cos(t) + dy * Math.sin(t);
    targetGravity.y = -dx * Math.sin(t) + dy * Math.cos(t);
  }

  // ---------- Shake to reset ----------
  // A real shake is a rapid back-and-forth. A drop or a bump is one big jolt
  // (plus some rattle) in a single direction. So we only count jolts that are
  // strong, spaced apart, and that reverse direction each time.
  const SHAKE_FORCE = 20;      // m/s^2 (~2g) of movement to count as a jolt
  const SHAKE_HITS = 6;        // alternating jolts needed (≈3 back-and-forths)...
  const SHAKE_WINDOW = 1500;   // ...within this many ms
  const SHAKE_GAP = 100;       // ms; jolts closer than this are the same jolt
  let gravityEst = null;       // low-passed gravity, for devices without e.acceleration
  let shakeHits = [];          // timestamps of alternating jolts
  let lastJolt = null;         // { t, x, y, z } of the last counted jolt
  let lastReset = 0;

  function onMotion(e) {
    const now = performance.now();

    // Movement without gravity. Prefer the sensor's own value; otherwise
    // subtract a running estimate of gravity.
    let lin = e.acceleration;
    if (!lin || lin.x == null) {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      if (!gravityEst) gravityEst = { x: a.x, y: a.y, z: a.z };
      gravityEst.x += (a.x - gravityEst.x) * 0.1;
      gravityEst.y += (a.y - gravityEst.y) * 0.1;
      gravityEst.z += (a.z - gravityEst.z) * 0.1;
      lin = { x: a.x - gravityEst.x, y: a.y - gravityEst.y, z: a.z - gravityEst.z };
    }

    if (Math.hypot(lin.x, lin.y, lin.z) < SHAKE_FORCE) return;
    if (lastJolt && now - lastJolt.t < SHAKE_GAP) return;

    const reversed = lastJolt &&
      lin.x * lastJolt.x + lin.y * lastJolt.y + lin.z * lastJolt.z < 0;
    if (!reversed) shakeHits = []; // same direction (e.g. bounce) starts over
    lastJolt = { t: now, x: lin.x, y: lin.y, z: lin.z };

    shakeHits = shakeHits.filter(t => now - t < SHAKE_WINDOW);
    shakeHits.push(now);
    if (shakeHits.length >= SHAKE_HITS && now - lastReset > 1500) {
      shakeHits = [];
      lastJolt = null;
      lastReset = now;
      resetJar();
    }
  }

  function resetJar() {
    stopRefill();
    pickles.length = 0;
    count = 0;
    saveCount();
    counterEl.textContent = count;
    hintEl.classList.remove('hidden'); // fresh jar: show the instructions again
    if (navigator.vibrate) navigator.vibrate(60);
  }

  // ---------- Desktop: press R to reset ----------
  // A mouse-driven device can't shake, so swap the hint and use the keyboard.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.getElementById('reset-hint').textContent = 'press R to reset to 0';
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return; // leave Cmd+R / Ctrl+R reload alone
    if (e.key === 'R') resetJar(); // capital R only (Shift+R or Caps Lock)
  });

  // ---------- Sensor permissions ----------
  function enableSensors() {
    window.addEventListener('deviceorientation', onOrientation);
    window.addEventListener('devicemotion', onMotion);
  }

  // iOS 13+ requires an explicit permission request inside a user gesture.
  const needsPermission =
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function';

  if (needsPermission) {
    const ask = () => {
      window.removeEventListener('pointerup', ask);
      const reqs = [DeviceOrientationEvent.requestPermission()];
      if (typeof DeviceMotionEvent !== 'undefined' &&
          typeof DeviceMotionEvent.requestPermission === 'function') {
        reqs.push(DeviceMotionEvent.requestPermission());
      }
      Promise.all(reqs)
        .then(states => { if (states.every(s => s === 'granted')) enableSensors(); })
        .catch(() => {});
    };
    window.addEventListener('pointerup', ask);
  } else {
    enableSensors();
  }

  // ---------- Physics ----------
  function clampToBounds(p) {
    const r = radius * p.scale;
    if (p.x < r) p.x = r;
    if (p.x > W - r) p.x = W - r;
    if (p.y < r) p.y = r;
    if (p.y > H - r) p.y = H - r;
  }

  // Keep a pickle inside the screen; remember which walls it touched.
  function collideWalls(p) {
    const r = radius * p.scale;
    if (p.x < r) { p.x = r; p.wallX = -1; }
    else if (p.x > W - r) { p.x = W - r; p.wallX = 1; }
    if (p.y < r) { p.y = r; p.wallY = -1; }
    else if (p.y > H - r) { p.y = H - r; p.wallY = 1; }
  }

  // Uniform grid broad-phase so a full jar stays fast.
  const grid = new Map();
  function buildGrid(cell) {
    grid.clear();
    for (let i = 0; i < pickles.length; i++) {
      const p = pickles[i];
      const key = ((p.x / cell) | 0) * 65536 + ((p.y / cell) | 0);
      let bucket = grid.get(key);
      if (!bucket) grid.set(key, (bucket = []));
      bucket.push(i);
    }
  }

  function resolvePair(a, b) {
    const ra = radius * a.scale, rb = radius * b.scale;
    let dx = b.x - a.x, dy = b.y - a.y;
    let d2 = dx * dx + dy * dy;
    const min = ra + rb;
    if (d2 >= min * min) return;

    if (d2 < 1e-6) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = dx * dx + dy * dy; }
    const d = Math.sqrt(d2);
    const nx = dx / d, ny = dy / d;

    // Push apart (velocities are derived from positions afterwards).
    const overlap = (min - d) * 0.5;
    a.x -= nx * overlap; a.y -= ny * overlap;
    b.x += nx * overlap; b.y += ny * overlap;
    a.contact = b.contact = true;
  }

  function collidePickles() {
    const cell = radius * 2;
    buildGrid(cell);
    for (let i = 0; i < pickles.length; i++) {
      const a = pickles[i];
      const cx = (a.x / cell) | 0, cy = (a.y / cell) | 0;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get((cx + ox) * 65536 + (cy + oy));
          if (!bucket) continue;
          for (const k of bucket) if (k > i) resolvePair(a, pickles[k]);
        }
      }
    }
  }

  function step(dt) {
    // Smooth the sensor so motion feels like liquid in a jar.
    const s = 1 - Math.exp(-dt * 12);
    gravity.x += (targetGravity.x - gravity.x) * s;
    gravity.y += (targetGravity.y - gravity.y) * s;

    const gx = gravity.x * GRAVITY, gy = gravity.y * GRAVITY;

    // Position-based dynamics: integrate, fix overlaps by moving positions,
    // then infer velocity from how far each pickle actually moved. This keeps
    // big piles calm instead of jittering.
    for (const p of pickles) {
      p.px = p.x; p.py = p.y;
      p.vx = (p.vx + gx * dt) * AIR_DAMPING;
      p.vy = (p.vy + gy * dt) * AIR_DAMPING;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.contact = false;
      p.wallX = p.wallY = 0;
    }

    for (let it = 0; it < SOLVER_ITERS; it++) {
      collidePickles();
      for (const p of pickles) collideWalls(p);
    }

    // Rolling direction: perpendicular to gravity.
    const glen = Math.hypot(gravity.x, gravity.y) || 1;
    const tx = gravity.y / glen, ty = -gravity.x / glen;

    for (const p of pickles) {
      p.vx = (p.x - p.px) / dt;
      p.vy = (p.y - p.py) / dt;

      // A bit of bounce + friction off the glass.
      if (p.wallX) { p.vx = -p.wallX * Math.abs(p.vx) * RESTITUTION; p.vy *= WALL_FRICTION; }
      if (p.wallY) { p.vy = -p.wallY * Math.abs(p.vy) * RESTITUTION; p.vx *= WALL_FRICTION; }

      const touching = p.contact || p.wallX || p.wallY;
      if (touching) {
        p.vx *= CONTACT_DAMPING; p.vy *= CONTACT_DAMPING;
        const roll = (p.vx * tx + p.vy * ty) / (radius * p.scale);
        p.spin += (roll - p.spin) * 0.08;
      }
      p.spin *= 0.998;
      p.angle += p.spin * dt;
    }
  }

  // ---------- Render ----------
  function draw() {
    ctx.clearRect(0, 0, W, H);
    if (!img.complete || !img.naturalWidth) return;

    for (const p of pickles) {
      const s = size * p.scale;
      ctx.save();
      ctx.globalAlpha = p.fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.drawImage(img, SRC.x, SRC.y, SRC.w, SRC.h, -s / 2, -s / 2 * (SRC.h / SRC.w), s, s * (SRC.h / SRC.w));
      ctx.restore();
    }
  }

  // ---------- Loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;

    for (const p of pickles) {
      if (p.popped) {
        // Quick shrink-and-fade; neighbours slide into the gap as it shrinks.
        p.scale -= dt * 6;
        p.fade = Math.max(0, p.scale);
      } else if (p.scale < 1) {
        p.scale = Math.min(1, p.scale + dt * 6);
      }
    }
    for (let i = pickles.length - 1; i >= 0; i--) {
      if (pickles[i].fade <= 0) pickles.splice(i, 1);
    }

    updateSize(dt);

    const h = dt / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) step(h);

    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
