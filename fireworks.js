/* ==========================================================================
   HAPPY NEW YEAR 2027 CORNER FIREWORKS (Vanilla Canvas — Zero Dependencies)
   - Launches from top-left and top-right corners (keeps center content clean)
   - Mixes classic radial starbursts with "2027" sparkling lightning-dot bursts
   - Active automatically: Dec 31, 2026 00:00:00 -> Feb 28, 2027 23:59:59.999
   - Preview override: append ?fireworks=1 to the URL anytime
   - Respects prefers-reduced-motion, tab visibility, and DPR scaling (max 2x)
   ========================================================================== */

(() => {
  'use strict';

  const CONFIG = {
    canvasId: 'fireworks-canvas',
    mobileBreakpoint: 768,
    maxDpr: 2,
    activeWindow: {
      // Months are 0-indexed: 11 = December, 1 = February
      start: new Date(2026, 11, 31, 0, 0, 0, 0),
      end: new Date(2027, 1, 28, 23, 59, 59, 999)
    },
    palettes: {
      dark: [
        ['#f97316', '#fbbf24', '#fde68a', '#ffffff'],
        ['#fbbf24', '#ffffff', '#f97316', '#38bdf8'],
        ['#fb7185', '#fbbf24', '#fde68a', '#ffffff'],
        ['#38bdf8', '#fde68a', '#ffffff', '#f97316']
      ],
      light: [
        ['#ea580c', '#d97706', '#f59e0b', '#9a3412'],
        ['#e11d48', '#ea580c', '#d97706', '#0284c7'],
        ['#0284c7', '#7c3aed', '#ea580c', '#d97706']
      ]
    },
    launchInterval: {
      desktop: { min: 2300, max: 3700 },
      mobile: { min: 3200, max: 4600 }
    },
    textBurstChance: 0.68
  };

  // Crisp 5x7 dot-matrix glyphs for "2", "0", "7"
  const GLYPHS_5X7 = {
    '2': [
      '01110',
      '10001',
      '00001',
      '00110',
      '01000',
      '10000',
      '11111'
    ],
    '0': [
      '01110',
      '10001',
      '10011',
      '10101',
      '11001',
      '10001',
      '01110'
    ],
    '7': [
      '11111',
      '00001',
      '00010',
      '00100',
      '01000',
      '01000',
      '01000'
    ]
  };

  function isWithinActiveWindow(now, searchStr) {
    try {
      const params = new URLSearchParams(searchStr || '');
      if (params.get('fireworks') === '1') return true;
    } catch (_) {}
    const t = now instanceof Date ? now.getTime() : Number(now);
    return t >= CONFIG.activeWindow.start.getTime() && t <= CONFIG.activeWindow.end.getTime();
  }

  // Expose helper for lightweight testing if needed
  if (typeof window !== 'undefined') {
    window.__fireworksActiveCheck = isWithinActiveWindow;
  }

  if (typeof document === 'undefined') return;

  const canvas = document.getElementById(CONFIG.canvasId);
  if (!canvas) return;

  const activeByDate = isWithinActiveWindow(new Date(), window.location.search);
  const reducedMotionMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  if (!activeByDate || (reducedMotionMq && reducedMotionMq.matches)) {
    canvas.classList.add('is-hidden');
    canvas.style.display = 'none';
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let isMobile = false;
  let rafId = null;
  let lastFrameMs = 0;
  let nextLaunchTimer = null;
  let resizeTimer = null;
  let paused = false;
  let cornerToggle = 0;

  const rockets = [];
  const sparks = [];
  const glyphDots = [];
  const flashes = [];

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function isLightTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light';
  }

  function pickPalette() {
    const set = isLightTheme() ? CONFIG.palettes.light : CONFIG.palettes.dark;
    return set[Math.floor(Math.random() * set.length)];
  }

  function resize() {
    width = window.innerWidth || document.documentElement.clientWidth || 1280;
    height = window.innerHeight || document.documentElement.clientHeight || 720;
    isMobile = width < CONFIG.mobileBreakpoint;
    dpr = Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function buildYearPoints(text, centerX, centerY) {
    const step = isMobile ? Math.max(4.5, Math.min(6.2, width * 0.0155)) : Math.max(6.2, Math.min(8.6, width * 0.0062));
    const charW = 5 * step;
    const charGap = step * 1.4;
    const totalW = text.length * charW + (text.length - 1) * charGap;
    const totalH = 7 * step;
    const startX = centerX - totalW / 2;
    const startY = centerY - totalH / 2;

    const pts = [];
    for (let i = 0; i < text.length; i++) {
      const glyph = GLYPHS_5X7[text[i]];
      if (!glyph) continue;
      const ox = startX + i * (charW + charGap);
      for (let row = 0; row < glyph.length; row++) {
        const line = glyph[row];
        for (let col = 0; col < line.length; col++) {
          if (line[col] === '1') {
            pts.push({
              x: ox + col * step + rand(-0.6, 0.6),
              y: startY + row * step + rand(-0.6, 0.6)
            });
          }
        }
      }
    }
    return { pts, step };
  }

  function spawnRocket(side, forceYearBurst) {
    const palette = pickPalette();
    const isYearBurst = typeof forceYearBurst === 'boolean'
      ? forceYearBurst
      : Math.random() < CONFIG.textBurstChance;

    const marginX = isMobile ? 0.24 : 0.16;
    const targetX = side === 'left'
      ? rand(width * (isMobile ? 0.21 : 0.12), width * (isMobile ? 0.30 : 0.22))
      : rand(width * (isMobile ? 0.70 : 0.78), width * (isMobile ? 0.79 : 0.88));
    const targetY = rand(height * (isMobile ? 0.10 : 0.11), height * (isMobile ? 0.18 : 0.22));

    const startX = side === 'left'
      ? rand(width * 0.01, width * (marginX * 0.45))
      : rand(width * (1 - marginX * 0.45), width * 0.99);
    const startY = rand(height * 0.36, height * 0.56);

    const flightDuration = rand(0.56, 0.78);
    rockets.push({
      x: startX,
      y: startY,
      startX,
      startY,
      targetX,
      targetY,
      elapsed: 0,
      duration: flightDuration,
      color: palette[0],
      palette,
      isYearBurst,
      trail: []
    });
  }

  function detonateRocket(rocket) {
    const { targetX: cx, targetY: cy, palette, isYearBurst } = rocket;

    // Brief radiant core flash
    flashes.push({
      x: cx,
      y: cy,
      radius: isMobile ? 42 : 68,
      life: 0,
      maxLife: 0.28,
      color: palette[1] || '#fbbf24'
    });

    if (isYearBurst) {
      const { pts, step } = buildYearPoints('2027', cx, cy);
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const col = palette[i % palette.length];
        glyphDots.push({
          originX: cx,
          originY: cy,
          x: cx,
          y: cy,
          tx: pt.x,
          ty: pt.y,
          vx: 0,
          vy: 0,
          age: 0,
          expandTime: rand(0.46, 0.62),
          holdTime: rand(1.05, 1.32),
          scatterTime: rand(1.05, 1.45),
          color: col,
          size: Math.max(1.8, step * 0.30) * rand(0.85, 1.2),
          phase: rand(0, Math.PI * 2),
          twinkleSpeed: rand(12, 22),
          released: false
        });
      }

      // Light ring of classic crackling lightning sparks behind the 2027 glyph
      const ringCount = isMobile ? 22 : 34;
      for (let i = 0; i < ringCount; i++) {
        const angle = (Math.PI * 2 * i) / ringCount + rand(-0.1, 0.1);
        const speed = rand(isMobile ? 55 : 85, isMobile ? 120 : 185);
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          age: 0,
          life: rand(0.65, 1.15),
          drag: 0.94,
          gravity: 55,
          size: rand(1.2, 2.3),
          color: palette[i % palette.length],
          twinkle: Math.random() < 0.7,
          phase: rand(0, Math.PI * 2)
        });
      }
    } else {
      // Classic full radial firework burst
      const count = isMobile ? 38 : 68;
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + rand(-0.08, 0.08);
        const speed = rand(isMobile ? 45 : 70, isMobile ? 135 : 220);
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          age: 0,
          life: rand(0.95, 1.65),
          drag: 0.955,
          gravity: 88,
          size: rand(1.4, 2.8),
          color: palette[i % palette.length],
          twinkle: Math.random() < 0.65,
          phase: rand(0, Math.PI * 2)
        });
      }
    }
  }

  function scheduleNextLaunch() {
    if (paused) return;
    if (nextLaunchTimer) clearTimeout(nextLaunchTimer);
    const range = isMobile ? CONFIG.launchInterval.mobile : CONFIG.launchInterval.desktop;
    const delay = rand(range.min, range.max);
    nextLaunchTimer = setTimeout(() => {
      if (paused) return;
      const dual = Math.random() < 0.24;
      if (dual) {
        spawnRocket('left', true);
        setTimeout(() => {
          if (!paused) spawnRocket('right', false);
        }, 260);
      } else {
        const side = cornerToggle % 2 === 0 ? 'left' : 'right';
        cornerToggle += 1;
        spawnRocket(side);
      }
      scheduleNextLaunch();
    }, delay);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function renderFrame(dt) {
    const light = isLightTheme();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, width, height);

    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';

    // 1. Core detonation flashes
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        flashes.splice(i, 1);
        continue;
      }
      const p = f.life / f.maxLife;
      const alpha = (1 - p) * (light ? 0.22 : 0.42);
      const r = f.radius * (0.4 + p * 0.9);
      const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, f.color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Rising corner rockets & glowing trails
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.elapsed += dt;
      const t = Math.min(1, r.elapsed / r.duration);
      const e = easeOutCubic(t);
      const arcLift = Math.sin(t * Math.PI) * -28;
      r.x = r.startX + (r.targetX - r.startX) * e;
      r.y = r.startY + (r.targetY - r.startY) * e + arcLift;
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 12) r.trail.shift();

      // Draw tapered glowing trail
      for (let j = 1; j < r.trail.length; j++) {
        const a = r.trail[j - 1];
        const b = r.trail[j];
        const ratio = j / r.trail.length;
        ctx.globalAlpha = ratio * (light ? 0.55 : 0.72);
        ctx.strokeStyle = j > r.trail.length - 3 ? (light ? r.color : '#ffffff') : r.color;
        ctx.lineWidth = Math.max(0.8, ratio * 2.4);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      // Rocket tip glow
      ctx.globalAlpha = light ? 0.9 : 1;
      ctx.fillStyle = light ? r.color : '#ffffff';
      ctx.beginPath();
      ctx.arc(r.x, r.y, 2.6, 0, Math.PI * 2);
      ctx.fill();

      if (t >= 1) {
        rockets.splice(i, 1);
        detonateRocket(r);
      }
    }

    // 3. Radial & accent lightning sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.age += dt;
      if (s.age >= s.life) {
        sparks.splice(i, 1);
        continue;
      }
      const dragPow = Math.pow(s.drag, dt * 60);
      s.vx *= dragPow;
      s.vy = s.vy * dragPow + s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;

      const p = s.age / s.life;
      let alpha = 1 - Math.pow(p, 1.5);
      if (s.twinkle) {
        alpha *= 0.45 + 0.55 * Math.abs(Math.sin(s.age * 19 + s.phase));
      }
      if (light) alpha *= 0.85;

      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (1 - p * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. "2027" sparkling lightning-dot matrix particles
    for (let i = glyphDots.length - 1; i >= 0; i--) {
      const d = glyphDots[i];
      d.age += dt;
      const totalLife = d.expandTime + d.holdTime + d.scatterTime;
      if (d.age >= totalLife) {
        glyphDots.splice(i, 1);
        continue;
      }

      let alpha = 1;
      let pulse = 1;

      if (d.age <= d.expandTime) {
        const t = easeOutCubic(d.age / d.expandTime);
        d.x = d.originX + (d.tx - d.originX) * t;
        d.y = d.originY + (d.ty - d.originY) * t;
        alpha = 0.5 + 0.5 * t;
        pulse = 1.25 - 0.25 * t;
      } else if (d.age <= d.expandTime + d.holdTime) {
        // Hold crisp "2027" formation with electric lightning-dot flicker
        const shimmer = Math.sin(d.age * d.twinkleSpeed + d.phase);
        d.x = d.tx + Math.sin(d.age * 4 + d.phase) * 0.45;
        d.y = d.ty + Math.cos(d.age * 3.5 + d.phase) * 0.45;
        alpha = 0.62 + 0.38 * Math.abs(shimmer);
        pulse = shimmer > 0.7 ? 1.4 : 0.96;

        // Occasional tiny falling micro-spark from the glowing digits
        if (!isMobile && Math.random() < dt * 0.35 && sparks.length < 180) {
          sparks.push({
            x: d.x,
            y: d.y,
            vx: rand(-14, 14),
            vy: rand(10, 32),
            age: 0,
            life: rand(0.28, 0.55),
            drag: 0.97,
            gravity: 65,
            size: rand(0.9, 1.5),
            color: d.color,
            twinkle: true,
            phase: rand(0, Math.PI * 2)
          });
        }
      } else {
        // Scatter downward gracefully with gravity & fade
        if (!d.released) {
          d.released = true;
          d.vx = rand(-22, 22);
          d.vy = rand(-10, 26);
        }
        const sp = (d.age - d.expandTime - d.holdTime) / d.scatterTime;
        d.vx *= Math.pow(0.97, dt * 60);
        d.vy += 68 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        alpha = (1 - Math.pow(sp, 1.35)) * (0.55 + 0.45 * Math.abs(Math.sin(d.age * d.twinkleSpeed + d.phase)));
        pulse = 1 - sp * 0.4;
      }

      if (light) alpha *= 0.9;
      ctx.globalAlpha = Math.max(0, alpha);

      // Soft outer halo on dark mode
      if (!light) {
        ctx.fillStyle = d.color;
        ctx.globalAlpha = Math.max(0, alpha * 0.35);
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.size * pulse * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Bright inner lightning core dot
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = light ? d.color : (pulse > 1.25 ? '#ffffff' : d.color);
      ctx.beginPath();
      ctx.arc(d.x, d.y, Math.max(1, d.size * pulse), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function loop(nowMs) {
    if (paused) {
      rafId = null;
      return;
    }
    if (!lastFrameMs) lastFrameMs = nowMs;
    const dt = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    renderFrame(dt);
    rafId = window.requestAnimationFrame(loop);
  }

  function start() {
    paused = false;
    lastFrameMs = 0;
    canvas.classList.remove('is-hidden');
    if (!rafId) rafId = window.requestAnimationFrame(loop);
    scheduleNextLaunch();
  }

  function stop(clear) {
    paused = true;
    if (nextLaunchTimer) {
      clearTimeout(nextLaunchTimer);
      nextLaunchTimer = null;
    }
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (clear) {
      rockets.length = 0;
      sparks.length = 0;
      glyphDots.length = 0;
      flashes.length = 0;
      ctx.clearRect(0, 0, width, height);
    }
  }

  function launchOpeningSalvo() {
    if (paused) return;
    spawnRocket('left', true);
    setTimeout(() => {
      if (!paused) spawnRocket('right', true);
    }, 380);
  }

  // Wait briefly if the 3s intro loader is currently covering the screen
  function kickOffWhenReady() {
    resize();
    start();
    const introActive = document.documentElement.classList.contains('intro-active');
    if (introActive) {
      const check = setInterval(() => {
        if (!document.documentElement.classList.contains('intro-active')) {
          clearInterval(check);
          setTimeout(launchOpeningSalvo, 200);
        }
      }, 180);
      setTimeout(() => clearInterval(check), 5000);
    } else {
      setTimeout(launchOpeningSalvo, 320);
    }
  }

  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stop(false);
    } else if (!reducedMotionMq || !reducedMotionMq.matches) {
      start();
    }
  });

  if (reducedMotionMq && typeof reducedMotionMq.addEventListener === 'function') {
    reducedMotionMq.addEventListener('change', (ev) => {
      if (ev.matches) {
        canvas.classList.add('is-hidden');
        stop(true);
      } else {
        start();
      }
    });
  }

  kickOffWhenReady();
})();
