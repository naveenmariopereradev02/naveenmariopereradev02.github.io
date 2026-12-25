/**
 * wrapped.js
 * Pure HTML5 <canvas> 9:16 Neon Wrapped exporter triggered by clicking
 * the #heroWrappedBtn button in the Hero actions bar.
 */
(function () {
  'use strict';

  const CANVAS_WIDTH = 1080;
  const CANVAS_HEIGHT = 1920;
  const NEON_LANG_COLORS = ['#d4ff3f', '#ff5fb7', '#c7b8ff', '#ff7a2f', '#3b5bff'];
  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  let storedProfile = null;
  let storedProjectsData = null;
  let modalMounted = false;
  let avatarImage = null;
  let avatarImageSrc = '';
  let avatarLoaded = false;
  let cachedPngBlob = null;
  let previousBodyOverflow = '';

  function parseNumber(val) {
    if (typeof val === 'number' && !isNaN(val)) return val;
    if (!val) return 0;
    const str = String(val).trim().toUpperCase();
    const num = parseFloat(str.replace(/[^0-9.]/g, ''));
    if (isNaN(num)) return 0;
    if (str.includes('M')) return Math.round(num * 1000000);
    if (str.includes('K')) return Math.round(num * 1000);
    return Math.round(num);
  }

  function computePowerTier(commits) {
    if (commits >= 1500) return { powerLevel: 'Legend', badge: 'Top 1%' };
    if (commits >= 1000) return { powerLevel: 'Architect', badge: 'Top 5%' };
    if (commits >= 500) return { powerLevel: 'Ninja', badge: 'Top 10%' };
    if (commits >= 200) return { powerLevel: 'Builder', badge: 'Top 20%' };
    return { powerLevel: 'Explorer', badge: 'Rising' };
  }

  function normalizeHeatmapMatrix(rawMatrix) {
    const emptyWeek = () => [0, 0, 0, 0, 0, 0, 0];
    if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) {
      return Array.from({ length: 52 }, emptyWeek);
    }
    const normalized = rawMatrix.map((week) => {
      const w = Array.isArray(week) ? week : [];
      const counts = [];
      for (let i = 0; i < 7; i++) {
        const cell = w[i];
        if (typeof cell === 'number') {
          counts.push(Math.max(0, cell));
        } else if (cell && typeof cell === 'object') {
          counts.push(Math.max(0, Number(cell.count) || 0));
        } else {
          counts.push(0);
        }
      }
      return counts;
    });

    if (normalized.length > 52) {
      return normalized.slice(-52);
    }
    if (normalized.length < 52) {
      const pad = Array.from({ length: 52 - normalized.length }, emptyWeek);
      return pad.concat(normalized);
    }
    return normalized;
  }

  function resolveWrappedData(profile, projectsData) {
    const p = profile || {};
    const data = projectsData || {};
    const stats = data.githubStats || {};
    const profileStats = p.githubStats || {};
    const precomputed = data.wrapped || {};

    const year = precomputed.year || new Date(data.generatedAt || Date.now()).getUTCFullYear();
    const rawHandle = profileStats.handle || data.username || p.githubUsername || 'naveenmariopereradev02';
    const handle = String(rawHandle).startsWith('@') ? String(rawHandle) : `@${rawHandle}`;
    const domain = profileStats.domain || 'naveenperera.dev';

    const commitsNum =
      typeof precomputed.commits === 'number'
        ? precomputed.commits
        : typeof stats.totalRepoCommits === 'number' && stats.totalRepoCommits > 0
        ? stats.totalRepoCommits
        : parseNumber(stats.commits);

    const longestStreak =
      typeof precomputed.longestStreak === 'number'
        ? precomputed.longestStreak
        : typeof stats.longestStreak === 'number'
        ? stats.longestStreak
        : (typeof profileStats.longestStreak === 'number' ? profileStats.longestStreak : 0);
    const activeStreak =
      typeof precomputed.activeStreak === 'number'
        ? precomputed.activeStreak
        : typeof stats.currentStreak === 'number'
        ? stats.currentStreak
        : (typeof profileStats.currentStreak === 'number' ? profileStats.currentStreak : 0);
    const stars =
      typeof precomputed.stars === 'number'
        ? precomputed.stars
        : (typeof stats.totalStars === 'number' ? stats.totalStars : 0);

    // Aggregate monthlyTotals, bestMonth, and bestDay from heatmap when not precomputed
    let months = Array.isArray(precomputed.monthlyTotals) && precomputed.monthlyTotals.length === 12
      ? precomputed.monthlyTotals.map((n) => Number(n) || 0)
      : null;
    let bestMonth = precomputed.bestMonth || '';
    let bestDay = precomputed.bestDay || '';

    const rawHeatmap = stats.heatmap;
    if ((!months || !bestMonth || !bestDay) && Array.isArray(rawHeatmap) && rawHeatmap.length > 0) {
      const mTotals = Array(12).fill(0);
      const dTotals = Array(7).fill(0);
      let hasDatedEntries = false;
      for (const week of rawHeatmap) {
        if (!Array.isArray(week)) continue;
        for (const day of week) {
          if (day && day.date) {
            const dt = new Date(`${day.date}T00:00:00Z`);
            if (!isNaN(dt.getTime())) {
              hasDatedEntries = true;
              const cnt = Number(day.count) || 0;
              mTotals[dt.getUTCMonth()] += cnt;
              dTotals[dt.getUTCDay()] += cnt;
            }
          }
        }
      }
      if (hasDatedEntries) {
        if (!months) months = mTotals;
        if (!bestMonth) {
          const maxM = Math.max(...months);
          bestMonth = maxM > 0 ? MONTH_NAMES[months.indexOf(maxM)] : 'September';
        }
        if (!bestDay) {
          const maxD = Math.max(...dTotals);
          bestDay = maxD > 0 ? WEEKDAY_NAMES[dTotals.indexOf(maxD)] : 'Wed';
        }
      }
    }

    if (!months) months = [0, 0, 0, 0, 16, 4, 37, 50, 234, 128, 215, 11];
    if (!bestMonth) bestMonth = 'September';
    if (!bestDay) bestDay = 'Wed';

    const fullHeatmap = normalizeHeatmapMatrix(precomputed.fullHeatmap || rawHeatmap);

    const summaryList = Array.isArray(data.languagesSummary) ? data.languagesSummary : [];
    let languages = summaryList.slice(0, 5).map((lang, idx) => ({
      name: lang.name || `Lang ${idx + 1}`,
      pct: Number(lang.percentage) || 0,
      color: NEON_LANG_COLORS[idx % NEON_LANG_COLORS.length]
    }));
    if (languages.length === 0) {
      languages = [
        { name: 'Dart', pct: 42.4, color: NEON_LANG_COLORS[0] },
        { name: 'JavaScript', pct: 39.0, color: NEON_LANG_COLORS[1] },
        { name: 'Python', pct: 18.6, color: NEON_LANG_COLORS[2] }
      ];
    }

    const computedTier = computePowerTier(commitsNum);
    const powerLevel = precomputed.powerLevel || computedTier.powerLevel;
    const badge = precomputed.badge || computedTier.badge;

    return {
      year,
      handle,
      domain,
      commits: commitsNum,
      commitsFormatted: commitsNum.toLocaleString('en-US'),
      longestStreak,
      activeStreak,
      stars,
      months,
      bestMonth,
      bestDay,
      fullHeatmap,
      languages,
      powerLevel,
      badge,
      avatarSrc: './avatar.jpg',
      avatarFallback: (p.avatarUrl && !String(p.avatarUrl).startsWith('http')) ? p.avatarUrl : './avatar.png'
    };
  }

  function injectStyles() {
    if (document.getElementById('wrappedModalStyles')) return;
    const style = document.createElement('style');
    style.id = 'wrappedModalStyles';
    style.textContent = `
      .wrapped-modal-backdrop {
        align-items: center;
        padding: 18px;
      }
      .wrapped-modal-panel {
        width: calc(100% - 8px);
        max-width: 440px;
        border-radius: 24px;
        background: rgba(16, 16, 20, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 28px 80px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
        color: #f8fafc;
        overflow: hidden;
        transform: translateY(10px) scale(0.98);
        transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .wrapped-modal-backdrop.open .wrapped-modal-panel {
        transform: translateY(0) scale(1);
      }
      html[data-theme="light"] .wrapped-modal-panel {
        background: rgba(255, 255, 255, 0.96);
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
        box-shadow: 0 28px 70px rgba(15, 23, 42, 0.22);
      }
      .wrapped-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 18px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      }
      html[data-theme="light"] .wrapped-modal-header {
        border-bottom-color: rgba(15, 23, 42, 0.09);
      }
      .wrapped-modal-title-group {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
      }
      .wrapped-modal-title {
        font-size: 1rem;
        font-weight: 800;
        letter-spacing: -0.02em;
        margin: 0;
        line-height: 1.2;
      }
      .wrapped-modal-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 0.72rem;
        font-family: var(--font-mono, monospace);
        color: #a1a1aa;
      }
      html[data-theme="light"] .wrapped-modal-badge {
        color: #52525b;
      }
      .wrapped-modal-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #d4ff3f;
        box-shadow: 0 0 8px rgba(212, 255, 63, 0.8);
      }
      .wrapped-modal-close {
        width: 34px;
        height: 34px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: inherit;
        font-size: 1.25rem;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background 0.18s ease, transform 0.18s ease;
      }
      .wrapped-modal-close:hover {
        background: rgba(255, 255, 255, 0.14);
        transform: scale(1.05);
      }
      html[data-theme="light"] .wrapped-modal-close {
        border-color: rgba(15, 23, 42, 0.14);
        background: rgba(15, 23, 42, 0.05);
      }
      html[data-theme="light"] .wrapped-modal-close:hover {
        background: rgba(15, 23, 42, 0.1);
      }
      .wrapped-modal-body {
        padding: 16px 18px 12px;
        display: flex;
        justify-content: center;
        align-items: center;
      }
      #wrappedExportCanvas {
        width: auto;
        max-width: 100%;
        max-height: min(68vh, 580px);
        aspect-ratio: 9 / 16;
        display: block;
        margin: 0 auto;
        border-radius: 16px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
        background: #141416;
      }
      .wrapped-modal-footer {
        padding: 12px 18px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        border-top: 1px solid rgba(255, 255, 255, 0.09);
      }
      html[data-theme="light"] .wrapped-modal-footer {
        border-top-color: rgba(15, 23, 42, 0.09);
      }
      .wrapped-size-readout {
        font-size: 0.74rem;
        font-family: var(--font-mono, monospace);
        color: #a1a1aa;
        white-space: nowrap;
      }
      html[data-theme="light"] .wrapped-size-readout {
        color: #52525b;
      }
      .wrapped-download-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 10px 18px;
        border-radius: 12px;
        border: none;
        background: #d4ff3f;
        color: #141416;
        font-size: 0.84rem;
        font-weight: 800;
        letter-spacing: -0.01em;
        cursor: pointer;
        box-shadow: 0 8px 22px rgba(212, 255, 63, 0.25);
        transition: transform 0.18s ease, filter 0.18s ease, box-shadow 0.18s ease;
      }
      .wrapped-download-btn:hover {
        transform: translateY(-1px);
        filter: brightness(1.04);
        box-shadow: 0 12px 26px rgba(212, 255, 63, 0.35);
      }
      .wrapped-download-btn:active {
        transform: translateY(0);
      }
      .wrapped-download-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
    `;
    document.head.appendChild(style);
  }

  function mountModal() {
    if (modalMounted) return;
    injectStyles();

    const backdrop = document.createElement('div');
    backdrop.className = 'glass-modal-backdrop wrapped-modal-backdrop';
    backdrop.id = 'wrappedModalBackdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'wrappedModalTitle');

    backdrop.innerHTML = `
      <div class="wrapped-modal-panel">
        <div class="wrapped-modal-header">
          <div class="wrapped-modal-title-group">
            <h3 class="wrapped-modal-title" id="wrappedModalTitle">My 2026 Wrapped</h3>
            <span class="wrapped-modal-badge">
              <span class="wrapped-modal-dot" aria-hidden="true"></span>
              9:16 • 1080×1920 PNG
            </span>
          </div>
          <button type="button" class="wrapped-modal-close" id="wrappedModalCloseBtn" aria-label="Close Wrapped preview">&times;</button>
        </div>
        <div class="wrapped-modal-body">
          <canvas id="wrappedExportCanvas" width="${CANVAS_WIDTH}" height="${CANVAS_HEIGHT}"></canvas>
        </div>
        <div class="wrapped-modal-footer">
          <span class="wrapped-size-readout" id="wrappedSizeReadout">Rendering 1080×1920...</span>
          <button type="button" class="wrapped-download-btn" id="wrappedDownloadPngBtn">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            Download PNG
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const closeBtn = document.getElementById('wrappedModalCloseBtn');
    const dlBtn = document.getElementById('wrappedDownloadPngBtn');

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && backdrop.classList.contains('open')) {
        close();
      }
    });
    dlBtn.addEventListener('click', downloadPng);

    modalMounted = true;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, r);
    } else {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
  }

  function drawTile(ctx, x, y, w, h, r, fill, stroke) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke && stroke !== 'transparent') {
      ctx.lineWidth = 2;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function drawCoverImage(ctx, img, loaded, x, y, w, h, r) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    if (loaded && img && img.naturalWidth > 0) {
      const ir = img.naturalWidth / img.naturalHeight;
      const tr = w / h;
      let dw = w;
      let dh = h;
      let dx = x;
      let dy = y;
      if (ir > tr) {
        dw = h * ir;
        dx = x - (dw - w) / 2;
      } else {
        dh = w / ir;
        dy = y - (dh - h) / 2;
      }
      ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      ctx.fillStyle = '#27272a';
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }

  function drawSparkle(ctx, cx, cy, outerR, innerR, fill) {
    ctx.save();
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4 - Math.PI / 2;
      const rad = i % 2 === 0 ? outerR : innerR;
      const px = cx + Math.cos(angle) * rad;
      const py = cy + Math.sin(angle) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function heatColor(count) {
    if (!count || count <= 0) return '#232328';
    if (count <= 3) return '#166534';
    if (count <= 7) return '#16a34a';
    if (count <= 25) return '#4ade80';
    return '#86efac';
  }

  function fitTextFont(ctx, text, maxWidth, startSize, minSize, weight, family) {
    let size = startSize;
    while (size > minSize) {
      ctx.font = `${weight} ${size}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth) break;
      size -= 2;
    }
    ctx.font = `${weight} ${size}px ${family}`;
    return size;
  }

  function loadAvatar(src, fallbackSrc) {
    return new Promise((resolve) => {
      if (avatarLoaded && avatarImage && avatarImageSrc === src) {
        resolve();
        return;
      }
      const img = new Image();
      let triedFallback = false;
      img.onload = () => {
        avatarImage = img;
        avatarImageSrc = src;
        avatarLoaded = true;
        resolve();
      };
      img.onerror = () => {
        if (!triedFallback && fallbackSrc && fallbackSrc !== src) {
          triedFallback = true;
          img.src = fallbackSrc;
        } else {
          avatarLoaded = false;
          resolve();
        }
      };
      img.src = src;
    });
  }

  async function renderWrappedCanvas() {
    mountModal();
    const canvas = document.getElementById('wrappedExportCanvas');
    const readout = document.getElementById('wrappedSizeReadout');
    const titleEl = document.getElementById('wrappedModalTitle');
    if (!canvas) return;

    const data = resolveWrappedData(storedProfile, storedProjectsData);
    if (titleEl) titleEl.textContent = `My ${data.year} Wrapped`;

    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch (_) {}
    }
    await loadAvatar(data.avatarSrc, data.avatarFallback);

    const ctx = canvas.getContext('2d');
    const W = CANVAS_WIDTH;
    const H = CANVAS_HEIGHT;
    canvas.width = W;
    canvas.height = H;

    const sansFont = "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const monoFont = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

    // Canvas backdrop
    ctx.fillStyle = '#141416';
    ctx.fillRect(0, 0, W, H);

    const padX = 56;
    const contentW = W - padX * 2;
    const gap = 24;
    const headerY = 62;
    const avatarSize = 210;

    // Header: Avatar + Title + Handle + Badge
    drawCoverImage(ctx, avatarImage, avatarLoaded, padX, headerY, avatarSize, avatarSize, 34);

    const textX = padX + avatarSize + 36;
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    fitTextFont(ctx, `My ${data.year}`, W - padX - textX, 114, 72, 900, sansFont);
    ctx.fillText(`My ${data.year}`, textX, headerY + 14);

    const handleY = headerY + 146;
    ctx.fillStyle = '#a1a1aa';
    fitTextFont(ctx, data.handle, W - padX - textX, 33, 22, 600, monoFont);
    ctx.fillText(data.handle, textX, handleY);

    ctx.font = `700 26px ${sansFont}`;
    const badgeW = ctx.measureText(data.badge).width + 40;
    const badgeH = 46;
    drawTile(ctx, textX, handleY + 46, badgeW, badgeH, 23, '#ffffff', 'transparent');
    ctx.fillStyle = '#141416';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.badge, textX + 20, handleY + 46 + badgeH / 2 + 1);

    // Row 1: Commits (Lime) + Streak (Hot Pink)
    const row1Y = headerY + avatarSize + 52;
    const row1H = 430;
    const commitsW = Math.round(contentW * 0.56);
    const streakW = contentW - commitsW - gap;
    const streakX = padX + commitsW + gap;

    // Commits tile
    drawTile(ctx, padX, row1Y, commitsW, row1H, 40, '#d4ff3f', 'transparent');
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)';
    ctx.font = `700 26px ${sansFont}`;
    ctx.fillText('COMMITS', padX + 34, row1Y + 28);

    ctx.fillStyle = '#111827';
    fitTextFont(ctx, data.commitsFormatted, commitsW - 64, 116, 68, 900, sansFont);
    ctx.fillText(data.commitsFormatted, padX + 32, row1Y + 84);

    // 12-month bar chart
    const maxM = Math.max(...data.months, 1);
    const barAreaX = padX + 34;
    const barAreaW = commitsW - 68;
    const barMaxH = 130;
    const barBottomY = row1Y + row1H - 32;
    const barGap = 8;
    const barW = (barAreaW - barGap * 11) / 12;

    data.months.forEach((val, idx) => {
      const bx = barAreaX + idx * (barW + barGap);
      const ratio = val / maxM;
      const bh = val === 0 ? 7 : Math.max(14, Math.round(ratio * barMaxH));
      const by = barBottomY - bh;
      let bColor = 'rgba(17, 24, 39, 0.16)';
      if (val === maxM && val > 0) bColor = '#141416';
      else if (val > 0) bColor = 'rgba(17, 24, 39, 0.55)';
      roundRectPath(ctx, bx, by, barW, bh, 5);
      ctx.fillStyle = bColor;
      ctx.fill();
    });

    // Streak tile
    drawTile(ctx, streakX, row1Y, streakW, row1H, 40, '#ff5fb7', 'transparent');
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)';
    ctx.font = `700 26px ${sansFont}`;
    ctx.fillText('STREAK', streakX + 34, row1Y + 28);

    ctx.fillStyle = '#111827';
    fitTextFont(ctx, String(data.longestStreak), streakW - 64, 118, 72, 900, sansFont);
    ctx.fillText(String(data.longestStreak), streakX + 32, row1Y + 84);

    ctx.fillStyle = '#111827';
    ctx.font = `800 34px ${sansFont}`;
    ctx.fillText('days longest', streakX + 34, row1Y + 220);

    ctx.fillStyle = 'rgba(17, 24, 39, 0.72)';
    ctx.font = `700 23px ${monoFont}`;
    ctx.fillText(`${data.activeStreak}d active streak`, streakX + 34, row1Y + 266);

    const sqCount = 7;
    const sqGap = 8;
    const sqAreaW = streakW - 68;
    const sqSize = Math.floor((sqAreaW - sqGap * (sqCount - 1)) / sqCount);
    const sqY = row1Y + row1H - 32 - sqSize;
    for (let i = 0; i < sqCount; i++) {
      const sx = streakX + 34 + i * (sqSize + sqGap);
      roundRectPath(ctx, sx, sqY, sqSize, sqSize, 8);
      ctx.fillStyle = i < 6 ? '#141416' : 'rgba(17, 24, 39, 0.22)';
      ctx.fill();
    }

    // Row 2: Best Month (Lavender), Best Day (Orange), Stars (Cobalt)
    const row2Y = row1Y + row1H + gap;
    const row2H = 290;
    const tile3W = (contentW - gap * 2) / 3;

    // Best Month
    drawTile(ctx, padX, row2Y, tile3W, row2H, 36, '#c7b8ff', 'transparent');
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)';
    ctx.font = `700 24px ${sansFont}`;
    ctx.fillText('BEST MONTH', padX + 28, row2Y + 26);
    ctx.fillStyle = '#111827';
    const monthFontSize = fitTextFont(ctx, data.bestMonth, tile3W - 52, 48, 30, 900, sansFont);
    ctx.fillText(data.bestMonth, padX + 28, row2Y + row2H - (monthFontSize + 36));

    // Best Day
    const dayX = padX + tile3W + gap;
    drawTile(ctx, dayX, row2Y, tile3W, row2H, 36, '#ff7a2f', 'transparent');
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)';
    ctx.font = `700 24px ${sansFont}`;
    ctx.fillText('BEST DAY', dayX + 28, row2Y + 26);
    ctx.fillStyle = '#111827';
    fitTextFont(ctx, data.bestDay, tile3W - 52, 82, 44, 900, sansFont);
    ctx.fillText(data.bestDay, dayX + 28, row2Y + row2H - 112);

    // Stars
    const starsX = dayX + tile3W + gap;
    drawTile(ctx, starsX, row2Y, tile3W, row2H, 36, '#3b5bff', 'transparent');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = `700 24px ${sansFont}`;
    ctx.fillText('STARS', starsX + 28, row2Y + 26);
    drawSparkle(ctx, starsX + tile3W - 56, row2Y + 62, 34, 10, '#ffffff');
    ctx.fillStyle = '#ffffff';
    fitTextFont(ctx, String(data.stars), tile3W - 52, 92, 48, 900, sansFont);
    ctx.fillText(String(data.stars), starsX + 28, row2Y + row2H - 116);

    // Languages Section
    const langY = row2Y + row2H + 44;
    ctx.fillStyle = '#a1a1aa';
    ctx.font = `700 24px ${sansFont}`;
    ctx.fillText('LANGUAGES', padX, langY);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 38px ${sansFont}`;
    const topLangName = data.languages[0].name;
    const topLangW = ctx.measureText(topLangName).width;
    ctx.fillText(topLangName, W - padX - topLangW, langY - 8);

    const barY = langY + 48;
    const barH = 34;
    ctx.save();
    roundRectPath(ctx, padX, barY, contentW, barH, barH / 2);
    ctx.clip();
    const totalPct = Math.max(data.languages.reduce((s, l) => s + l.pct, 0), 1);
    let curX = padX;
    data.languages.forEach((l, i) => {
      const segW =
        i === data.languages.length - 1
          ? padX + contentW - curX
          : Math.round((l.pct / totalPct) * contentW);
      ctx.fillStyle = l.color;
      ctx.fillRect(curX, barY, segW, barH);
      curX += segW;
    });
    ctx.restore();

    // Language Legend
    const legY = barY + barH + 24;
    ctx.font = `600 25px ${sansFont}`;
    let lx = padX;
    let ly = legY;
    const dotSize = 20;
    data.languages.forEach((l) => {
      const label = `${l.name} ${l.pct}%`;
      const itemW = dotSize + 10 + ctx.measureText(label).width + 26;
      if (lx + itemW > W - padX) {
        lx = padX;
        ly += 42;
      }
      roundRectPath(ctx, lx, ly + 3, dotSize, dotSize, 5);
      ctx.fillStyle = l.color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, lx + dotSize + 10, ly);
      lx += itemW;
    });

    // Power Level Pill
    const powerY = ly + 64;
    const powerH = 96;
    drawTile(ctx, padX, powerY, contentW, powerH, 28, 'rgba(255, 255, 255, 0.03)', 'rgba(255, 255, 255, 0.35)');
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#a1a1aa';
    ctx.font = `700 26px ${sansFont}`;
    ctx.fillText('POWER LEVEL', padX + 34, powerY + powerH / 2 + 1);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 40px ${sansFont}`;
    const plW = ctx.measureText(data.powerLevel).width;
    ctx.fillText(data.powerLevel, W - padX - 34 - plW, powerY + powerH / 2 + 1);

    // 52x7 Heatmap Matrix
    const heatY = powerY + powerH + 34;
    const cols = data.fullHeatmap.length;
    const rows = 7;
    const cellGap = 4;
    const cellSize = (contentW - cellGap * (cols - 1)) / cols;

    for (let cIdx = 0; cIdx < cols; cIdx++) {
      const week = data.fullHeatmap[cIdx];
      for (let rIdx = 0; rIdx < rows; rIdx++) {
        const count = week[rIdx] || 0;
        const cx = padX + cIdx * (cellSize + cellGap);
        const cy = heatY + rIdx * (cellSize + cellGap);
        const col = heatColor(count);
        ctx.save();
        if (count >= 16) {
          ctx.shadowColor = col;
          ctx.shadowBlur = 10;
        }
        roundRectPath(ctx, cx, cy, cellSize, cellSize, 3.5);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.restore();
      }
    }

    // Footer Branding
    const footY = H - 64;
    ctx.textBaseline = 'middle';
    drawTile(ctx, padX, footY - 14, 28, 28, 7, '#ffffff', 'transparent');
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 28px ${monoFont}`;
    ctx.fillText(data.domain, padX + 42, footY);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = `700 24px ${sansFont}`;
    const rightBrand = `GITHUB WRAPPED ${data.year}`;
    const rbW = ctx.measureText(rightBrand).width;
    ctx.fillText(rightBrand, W - padX - rbW, footY);

    cachedPngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (readout) {
      const kb = cachedPngBlob ? Math.round(cachedPngBlob.size / 1024) : 0;
      readout.textContent = kb > 0 ? `1080×1920 • ~${kb} KB PNG` : '1080×1920 PNG';
    }
  }

  async function downloadPng() {
    const canvas = document.getElementById('wrappedExportCanvas');
    const dlBtn = document.getElementById('wrappedDownloadPngBtn');
    if (!canvas) return;

    if (dlBtn) dlBtn.disabled = true;
    try {
      const blob = cachedPngBlob || await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return;
      const data = resolveWrappedData(storedProfile, storedProjectsData);
      const filename = `naveen-perera-wrapped-${data.year}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (typeof window.showPortfolioToast === 'function') {
        window.showPortfolioToast(`Downloaded ${filename} ✓`);
      }
    } finally {
      if (dlBtn) dlBtn.disabled = false;
    }
  }

  async function ensureDataLoaded() {
    if (storedProfile && storedProjectsData) return;
    try {
      const [pRes, projRes] = await Promise.all([
        storedProfile ? Promise.resolve(null) : fetch('./profile.json', { cache: 'no-store' }),
        storedProjectsData ? Promise.resolve(null) : fetch('./projects.json', { cache: 'no-store' })
      ]);
      if (pRes && pRes.ok) storedProfile = await pRes.json();
      if (projRes && projRes.ok) storedProjectsData = await projRes.json();
    } catch (_) {}
  }

  async function open() {
    mountModal();
    const backdrop = document.getElementById('wrappedModalBackdrop');
    if (!backdrop) return;
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    backdrop.classList.add('open');
    backdrop.setAttribute('aria-hidden', 'false');

    await ensureDataLoaded();
    await renderWrappedCanvas();
  }

  function close() {
    const backdrop = document.getElementById('wrappedModalBackdrop');
    if (!backdrop) return;
    backdrop.classList.remove('open');
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = previousBodyOverflow;
  }

  function setData(profile, projectsData) {
    if (profile) storedProfile = profile;
    if (projectsData) storedProjectsData = projectsData;
    const backdrop = document.getElementById('wrappedModalBackdrop');
    if (backdrop && backdrop.classList.contains('open')) {
      renderWrappedCanvas();
    }
  }

  function bindHeroTrigger() {
    const btn = document.getElementById('heroWrappedBtn');
    if (!btn || btn.dataset.wrappedBound === '1') return;
    btn.dataset.wrappedBound = '1';
    btn.addEventListener('click', () => {
      open();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindHeroTrigger);
  } else {
    bindHeroTrigger();
  }

  window.PortfolioWrapped = {
    setData,
    open,
    close
  };
})();
