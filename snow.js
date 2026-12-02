/* ==========================================================================
   SEASONAL FALLING SNOW EFFECT (Vanilla Canvas — No External Dependencies)
   - Auto-enabled between 1 December and 5 January (unless overridden via toggle)
   - Respects prefers-reduced-motion and pauses when tab is hidden
   - Retina/mobile DPR scaling, debounced resize, subtle desktop mouse push
   ========================================================================== */

(() => {
  'use strict';

  /**
   * Single configuration object — tweak any visual or behavior parameter here.
   */
  const SNOW_CONFIG = {
    canvasId: 'snow-canvas',
    toggleBtnId: 'snowToggleBtn',
    storageKey: 'naveen-portfolio-snow',

    // Responsive flake counts
    count: {
      desktop: 120,
      mobile: 50,
      mobileBreakpoint: 768,
    },

    // Snowflake diameter in CSS pixels (approx. 1–4 px visual core)
    size: {
      min: 1.2,
      max: 4.0,
    },

    // Vertical fall speed in CSS px per 60fps frame (scaled by depth)
    speed: {
      min: 0.35,
      max: 1.35,
    },

    // Depth-mapped flake opacity
    opacity: {
      min: 0.3,
      max: 0.88,
    },

    // Ambient horizontal breeze (px per 60fps frame)
    wind: 0.08,

    // Individual sine-wave sideways drift
    sway: {
      amplitudeMin: 0.16,
      amplitudeMax: 0.65,
      speedMin: 0.008,
      speedMax: 0.022,
    },

    // Subtle soft-white / ice-blue palettes per theme
    colors: {
      dark: ['#ffffff', '#f0f9ff', '#e0f2fe', '#bae6fd'],
      light: ['#60a5fa', '#38bdf8', '#7dd3fc', '#94a3b8'],
    },

    // Radial-gradient glow settings (pre-rendered offscreen for 60fps smoothness)
    glow: {
      haloScale: 2.35,
      coreStop: 0.3,
      midStop: 0.62,
      midAlphaDark: 0.42,
      midAlphaLight: 0.28,
    },

    // Subtle horizontal push from mouse movement (disabled on touch devices)
    mouse: {
      enabled: true,
      strength: 0.42,
      smoothing: 0.045,
    },

    // Auto-enable window: 1 December – 5 January (inclusive)
    season: {
      startMonth: 12,
      startDay: 1,
      endMonth: 1,
      endDay: 5,
    },

    // Cap DPR at 2 to stay sharp on retina/mobile without excessive GPU fill cost
    maxDpr: 2,
    resizeDebounceMs: 150,
  };

  const canvas = document.getElementById(SNOW_CONFIG.canvasId);
  if (!canvas || !canvas.getContext) return;

  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;

  const toggleBtn = document.getElementById(SNOW_CONFIG.toggleBtnId);
  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  const isFinePointerDevice = (() => {
    if (!window.matchMedia) return false;
    const fine = window.matchMedia('(pointer: fine)').matches;
    const noHover = window.matchMedia('(hover: none)').matches;
    return fine && !noHover;
  })();

  let width = 0;
  let height = 0;
  let dpr = 1;
  let flakes = [];
  let sprites = [];
  let currentTheme = getThemeMode();

  let enabled = false;
  let reducedMotion = Boolean(reducedMotionQuery.matches);
  let rafId = null;
  let lastTimestamp = 0;
  let resizeTimer = null;

  let targetMousePush = 0;
  let currentMousePush = 0;

  /* ------------------------------------------------------------------------
     Helpers: Season, Storage, Theme, Random
     ------------------------------------------------------------------------ */
  function isWithinSnowSeason(date = new Date()) {
    const month = date.getMonth() + 1; // 1–12
    const day = date.getDate();        // 1–31
    const { startMonth, startDay, endMonth, endDay } = SNOW_CONFIG.season;
    const current = month * 100 + day;
    const start = startMonth * 100 + startDay;
    const end = endMonth * 100 + endDay;

    if (start <= end) {
      return current >= start && current <= end;
    }
    return current >= start || current <= end;
  }

  function readStoredPreference() {
    try {
      const value = window.localStorage.getItem(SNOW_CONFIG.storageKey);
      if (value === 'on') return true;
      if (value === 'off') return false;
    } catch (_) {
      // Ignore storage errors (private browsing / disabled storage)
    }
    return null;
  }

  function writeStoredPreference(isOn) {
    try {
      window.localStorage.setItem(SNOW_CONFIG.storageKey, isOn ? 'on' : 'off');
    } catch (_) {
      // Ignore storage errors
    }
  }

  function getThemeMode() {
    return document.documentElement.getAttribute('data-theme') === 'light'
      ? 'light'
      : 'dark';
  }

  function randomRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function getTargetFlakeCount(viewportWidth) {
    return viewportWidth < SNOW_CONFIG.count.mobileBreakpoint
      ? SNOW_CONFIG.count.mobile
      : SNOW_CONFIG.count.desktop;
  }

  /* ------------------------------------------------------------------------
     Offscreen Radial-Gradient Glow Sprites (fast & subtle on #070709)
     ------------------------------------------------------------------------ */
  function buildSprites(theme) {
    const palette = theme === 'light' ? SNOW_CONFIG.colors.light : SNOW_CONFIG.colors.dark;
    const midAlpha = theme === 'light' ? SNOW_CONFIG.glow.midAlphaLight : SNOW_CONFIG.glow.midAlphaDark;
    const spriteSize = 64;
    const half = spriteSize / 2;

    sprites = palette.map((hex) => {
      const offscreen = document.createElement('canvas');
      offscreen.width = spriteSize;
      offscreen.height = spriteSize;
      const octx = offscreen.getContext('2d');
      if (!octx) return offscreen;

      const grad = octx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, hexToRgba(hex, 1));
      grad.addColorStop(SNOW_CONFIG.glow.coreStop, hexToRgba(hex, 0.92));
      grad.addColorStop(SNOW_CONFIG.glow.midStop, hexToRgba(hex, midAlpha));
      grad.addColorStop(1, hexToRgba(hex, 0));

      octx.fillStyle = grad;
      octx.beginPath();
      octx.arc(half, half, half, 0, Math.PI * 2);
      octx.fill();
      return offscreen;
    });
  }

  /* ------------------------------------------------------------------------
     Flake Factory & Viewport Management
     ------------------------------------------------------------------------ */
  function createFlake(spawnAtTop) {
    // Slightly bias depth toward smaller, calmer background flakes
    const depth = Math.pow(Math.random(), 1.25);
    const diameter = SNOW_CONFIG.size.min + depth * (SNOW_CONFIG.size.max - SNOW_CONFIG.size.min);
    const radius = diameter / 2;
    const drawRadius = radius * SNOW_CONFIG.glow.haloScale;

    const speedY =
      (SNOW_CONFIG.speed.min + depth * (SNOW_CONFIG.speed.max - SNOW_CONFIG.speed.min)) *
      randomRange(0.88, 1.12);

    const opacity =
      SNOW_CONFIG.opacity.min + depth * (SNOW_CONFIG.opacity.max - SNOW_CONFIG.opacity.min);

    const margin = drawRadius + 4;
    const y = spawnAtTop ? -margin - Math.random() * 24 : randomRange(-margin, height);

    return {
      x: Math.random() * width,
      y,
      depth,
      radius,
      drawRadius,
      drawSize: drawRadius * 2,
      speedY,
      opacity,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: randomRange(SNOW_CONFIG.sway.speedMin, SNOW_CONFIG.sway.speedMax),
      swayAmp: randomRange(SNOW_CONFIG.sway.amplitudeMin, SNOW_CONFIG.sway.amplitudeMax),
      spriteIndex: Math.floor(Math.random() * Math.max(sprites.length, 1)),
    };
  }

  function syncFlakeCount() {
    const targetCount = getTargetFlakeCount(width);
    if (flakes.length < targetCount) {
      const hadFlakes = flakes.length > 0;
      const needed = targetCount - flakes.length;
      for (let i = 0; i < needed; i += 1) {
        flakes.push(createFlake(hadFlakes));
      }
    } else if (flakes.length > targetCount) {
      flakes.length = targetCount;
    }
  }

  function resizeCanvas() {
    const prevWidth = width || window.innerWidth;
    const prevHeight = height || window.innerHeight;

    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, SNOW_CONFIG.maxDpr);

    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Keep existing flakes proportionally positioned on resize
    if (flakes.length > 0 && prevWidth > 0 && prevHeight > 0) {
      const scaleX = width / prevWidth;
      const scaleY = height / prevHeight;
      for (let i = 0; i < flakes.length; i += 1) {
        flakes[i].x *= scaleX;
        flakes[i].y *= scaleY;
      }
    }

    syncFlakeCount();
  }

  function clearCanvas() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
  }

  /* ------------------------------------------------------------------------
     Animation Loop
     ------------------------------------------------------------------------ */
  function step(timestamp) {
    if (!enabled || reducedMotion || document.hidden) {
      rafId = null;
      return;
    }

    if (!lastTimestamp) {
      lastTimestamp = timestamp;
    }

    // Normalize frame delta to 60fps and clamp to avoid jumps after tab switch
    const dt = Math.min((timestamp - lastTimestamp) / 16.6667, 2.5);
    lastTimestamp = timestamp;

    // Smoothly approach mouse wind push on desktop pointers
    currentMousePush += (targetMousePush - currentMousePush) * Math.min(1, SNOW_CONFIG.mouse.smoothing * dt);

    ctx.clearRect(0, 0, width, height);

    const wind = SNOW_CONFIG.wind;
    const spriteCount = sprites.length;

    for (let i = 0; i < flakes.length; i += 1) {
      const flake = flakes[i];

      flake.swayPhase += flake.swaySpeed * dt;
      const swayX = Math.sin(flake.swayPhase) * flake.swayAmp;
      const mouseX = currentMousePush * (0.45 + flake.depth * 0.75);

      flake.y += flake.speedY * dt;
      flake.x += (wind + swayX + mouseX) * dt;

      const margin = flake.drawRadius + 4;

      // Seamless top wrap when flake drifts below the viewport
      if (flake.y - flake.drawRadius > height) {
        flake.y = -margin;
        flake.x = Math.random() * width;
      }

      // Seamless horizontal wrap
      if (flake.x - flake.drawRadius > width) {
        flake.x = -margin;
      } else if (flake.x + flake.drawRadius < 0) {
        flake.x = width + margin;
      }

      const sprite = sprites[flake.spriteIndex % spriteCount];
      if (!sprite) continue;

      ctx.globalAlpha = flake.opacity;
      ctx.drawImage(
        sprite,
        flake.x - flake.drawRadius,
        flake.y - flake.drawRadius,
        flake.drawSize,
        flake.drawSize
      );
    }

    ctx.globalAlpha = 1;
    rafId = window.requestAnimationFrame(step);
  }

  function startAnimation() {
    if (reducedMotion || !enabled || document.hidden) return;
    canvas.classList.remove('is-hidden');
    if (flakes.length === 0) {
      resizeCanvas();
    }
    if (rafId === null) {
      lastTimestamp = 0;
      rafId = window.requestAnimationFrame(step);
    }
  }

  function stopAnimation(shouldClear) {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTimestamp = 0;
    if (shouldClear) {
      canvas.classList.add('is-hidden');
      clearCanvas();
    }
  }

  /* ------------------------------------------------------------------------
     UI Sync & Controls
     ------------------------------------------------------------------------ */
  function updateToggleUI() {
    if (!toggleBtn) return;

    const isActive = enabled && !reducedMotion;
    toggleBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    toggleBtn.classList.toggle('is-active', isActive);

    if (reducedMotion) {
      toggleBtn.disabled = true;
      toggleBtn.setAttribute('aria-disabled', 'true');
      toggleBtn.title = 'Snow effect disabled (prefers-reduced-motion is enabled)';
    } else {
      toggleBtn.disabled = false;
      toggleBtn.removeAttribute('aria-disabled');
      toggleBtn.title = isActive
        ? 'Snow Effect: On — Click to turn off'
        : 'Snow Effect: Off — Click to turn on';
    }
  }

  function setSnowEnabled(nextState, persist) {
    enabled = Boolean(nextState);
    if (persist) {
      writeStoredPreference(enabled);
    }

    updateToggleUI();

    if (enabled && !reducedMotion) {
      startAnimation();
    } else {
      stopAnimation(true);
    }
  }

  /* ------------------------------------------------------------------------
     Event Listeners
     ------------------------------------------------------------------------ */
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      if (reducedMotion) return;
      setSnowEnabled(!enabled, true);
    });
  }

  window.addEventListener(
    'resize',
    () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeCanvas();
      }, SNOW_CONFIG.resizeDebounceMs);
    },
    { passive: true }
  );

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAnimation(false);
    } else if (enabled && !reducedMotion) {
      startAnimation();
    }
  });

  if (SNOW_CONFIG.mouse.enabled && isFinePointerDevice) {
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType !== 'mouse' || width <= 0) return;
        const normalized = (event.clientX / width - 0.5) * 2; // -1 to 1
        targetMousePush = normalized * SNOW_CONFIG.mouse.strength;
      },
      { passive: true }
    );

    window.addEventListener('pointerleave', () => {
      targetMousePush = 0;
    });

    window.addEventListener('blur', () => {
      targetMousePush = 0;
    });
  }

  // Listen for live OS prefers-reduced-motion changes
  const handleReducedMotionChange = (event) => {
    reducedMotion = Boolean(event.matches);
    updateToggleUI();
    if (reducedMotion) {
      stopAnimation(true);
    } else if (enabled) {
      startAnimation();
    }
  };

  if (typeof reducedMotionQuery.addEventListener === 'function') {
    reducedMotionQuery.addEventListener('change', handleReducedMotionChange);
  } else if (typeof reducedMotionQuery.addListener === 'function') {
    reducedMotionQuery.addListener(handleReducedMotionChange);
  }

  // Observe Dark / Light theme attribute changes so flake palette updates live
  if (typeof MutationObserver === 'function') {
    const themeObserver = new MutationObserver(() => {
      const nextTheme = getThemeMode();
      if (nextTheme !== currentTheme) {
        currentTheme = nextTheme;
        buildSprites(currentTheme);
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  /* ------------------------------------------------------------------------
     Initialize
     ------------------------------------------------------------------------ */
  buildSprites(currentTheme);
  resizeCanvas();

  const stored = readStoredPreference();
  const initialEnabled = stored !== null ? stored : isWithinSnowSeason();

  setSnowEnabled(initialEnabled, false);
})();
