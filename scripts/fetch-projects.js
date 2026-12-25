#!/usr/bin/env node
/**
 * scripts/fetch-projects.js
 *
 * Automatically fetches public GitHub repositories, README summaries, and
 * per-repository language byte breakdowns via the GitHub REST API, merges
 * manual overrides from overrides.json, and writes projects.json.
 *
 * Designed to run inside GitHub Actions (zero npm dependencies required;
 * uses Node 18/20+ built-in fetch).
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PROFILE_PATH = path.join(ROOT_DIR, 'profile.json');
const OVERRIDES_PATH = path.join(ROOT_DIR, 'overrides.json');
const PROJECTS_PATH = path.join(ROOT_DIR, 'projects.json');

// Official GitHub Linguist colors for common languages + deterministic fallback
const LANGUAGE_COLORS = {
  Python: '#3572A5',
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Java: '#b07219',
  Dart: '#00B4AB',
  SQL: '#e38c00',
  HTML: '#e34c26',
  CSS: '#563d7c',
  'HTML/CSS': '#e34c26',
  C: '#555555',
  'C++': '#f34b7d',
  'C#': '#178600',
  Go: '#00ADD8',
  Rust: '#dea584',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
  PHP: '#4F5D95',
  Ruby: '#701516',
  Shell: '#89e051',
  Dockerfile: '#384d54',
  Jupyter: '#DA5B0B',
  'Jupyter Notebook': '#DA5B0B',
  Vue: '#41b883',
  Svelte: '#ff3e00'
};

function getLanguageColor(lang) {
  if (LANGUAGE_COLORS[lang]) return LANGUAGE_COLORS[lang];
  // Deterministic vibrant HSL color converted to hex for any new language
  let hash = 0;
  for (let i = 0; i < lang.length; i++) {
    hash = lang.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 75%, 55%)`;
}

function readJsonSafe(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function formatMonthYear(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function buildDateLabel(createdAt, pushedAt, isOngoing) {
  const start = formatMonthYear(createdAt);
  const end = formatMonthYear(pushedAt);
  if (isOngoing) {
    return start ? `${start} — Present` : 'Ongoing';
  }
  if (!start) return end || '';
  if (!end || start === end) return start;
  if (new Date(pushedAt).getTime() < new Date(createdAt).getTime()) return start;
  return `${start} — ${end}`;
}

/**
 * Extracts a clean first paragraph summary and bullet points from raw README markdown.
 */
function parseReadme(rawMarkdown) {
  if (!rawMarkdown || typeof rawMarkdown !== 'string') {
    return { excerpt: '', highlights: [] };
  }

  const lines = rawMarkdown
    .replace(/\r\n/g, '\n')
    .split('\n');

  const paragraphs = [];
  const bullets = [];
  let currentPara = [];
  let inCodeBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    // Skip headings, HTML tags, markdown images/badges, horizontal rules, tables
    if (
      line.startsWith('#') ||
      line.startsWith('![') ||
      line.startsWith('[![') ||
      line.startsWith('<') ||
      line.startsWith('---') ||
      line.startsWith('===') ||
      line.startsWith('|')
    ) {
      if (currentPara.length > 0) {
        paragraphs.push(currentPara.join(' '));
        currentPara = [];
      }
      continue;
    }

    // Collect bullet points
    if (/^[-*+]\s+/.test(line)) {
      if (currentPara.length > 0) {
        paragraphs.push(currentPara.join(' '));
        currentPara = [];
      }
      const cleanBullet = cleanMarkdownInline(line.replace(/^[-*+]\s+/, ''));
      if (cleanBullet.length > 20 && bullets.length < 5) {
        bullets.push(cleanBullet);
      }
      continue;
    }

    if (line === '') {
      if (currentPara.length > 0) {
        paragraphs.push(currentPara.join(' '));
        currentPara = [];
      }
    } else {
      currentPara.push(line);
    }
  }

  if (currentPara.length > 0) {
    paragraphs.push(currentPara.join(' '));
  }

  const cleanParagraphs = paragraphs
    .map(cleanMarkdownInline)
    .filter((p) => p.length > 25);

  let excerpt = cleanParagraphs[0] || '';
  if (excerpt.length > 280) {
    excerpt = excerpt.slice(0, 277).trim() + '...';
  }

  return { excerpt, highlights: bullets };
}

function cleanMarkdownInline(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // remove inline images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // keep link text
    .replace(/[*_`~]/g, '') // strip emphasis/code markers
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithRetry(url, options, maxAttempts = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, options);
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

async function githubFetch(url, token, accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': 'naveen-portfolio-updater',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetchWithRetry(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} on ${url}: ${await res.text()}`);
  }
  if (accept === 'application/vnd.github.raw') {
    return await res.text();
  }
  return await res.json();
}

async function githubFetchWithHeaders(url, token, accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': 'naveen-portfolio-updater',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetchWithRetry(url, { headers });
  if (res.status === 404) return { data: null, headers: res.headers };
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} on ${url}: ${await res.text()}`);
  }
  const data = accept === 'application/vnd.github.raw' ? await res.text() : await res.json();
  return { data, headers: res.headers };
}

function parseLastPageFromLink(linkHeader) {
  if (!linkHeader) return null;
  const match = String(linkHeader).match(/[?&]page=(\d+)>;\s*rel="last"/i);
  return match ? Number(match[1]) : null;
}

function parseStatNumber(val) {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const str = String(val).trim().toUpperCase();
  const num = parseFloat(str.replace(/[^0-9.]/g, ''));
  if (isNaN(num)) return 0;
  if (str.includes('K')) return Math.round(num * 1000);
  if (str.includes('M')) return Math.round(num * 1000000);
  return Math.round(num);
}

async function fetchUserContributionTelemetry(username, token) {
  if (!token || !username) return null;
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
      }
    }
  `;

  try {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'naveen-portfolio-updater'
      },
      body: JSON.stringify({ query, variables: { login: username } })
    });
    if (!res.ok) return null;
    const json = await res.json();
    const collection = json && json.data && json.data.user && json.data.user.contributionsCollection;
    if (!collection || !collection.contributionCalendar) return null;

    const weeks = collection.contributionCalendar.weeks || [];
    const days = weeks
      .flatMap((w) => w.contributionDays || [])
      .filter((d) => d && d.date)
      .sort((a, b) => a.date.localeCompare(b.date));

    let longestStreak = 0;
    let running = 0;
    for (const d of days) {
      if ((d.contributionCount || 0) > 0) {
        running += 1;
        if (running > longestStreak) longestStreak = running;
      } else {
        running = 0;
      }
    }

    let currentStreak = 0;
    if (days.length > 0) {
      let idx = days.length - 1;
      if ((days[idx].contributionCount || 0) === 0 && idx > 0) {
        idx -= 1;
      }
      while (idx >= 0 && (days[idx].contributionCount || 0) > 0) {
        currentStreak += 1;
        idx -= 1;
      }
    }

    const recentWeeks = weeks.slice(-38).map((w) =>
      (w.contributionDays || []).map((d) => ({
        date: d.date,
        count: Number(d.contributionCount) || 0
      }))
    );

    const fullHeatmap = weeks.slice(-52).map((w) =>
      (w.contributionDays || []).map((d) => ({
        date: d.date,
        count: Number(d.contributionCount) || 0
      }))
    );

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const monthlyTotals = Array(12).fill(0);
    const weekdayTotals = Array(7).fill(0);
    for (const d of days) {
      const dt = new Date(`${d.date}T00:00:00Z`);
      if (isNaN(dt.getTime())) continue;
      const cnt = Number(d.contributionCount) || 0;
      monthlyTotals[dt.getUTCMonth()] += cnt;
      weekdayTotals[dt.getUTCDay()] += cnt;
    }
    const maxMonthVal = Math.max(...monthlyTotals);
    const bestMonth = maxMonthVal > 0 ? monthNames[monthlyTotals.indexOf(maxMonthVal)] : 'September';
    const maxWeekdayVal = Math.max(...weekdayTotals);
    const bestDay = maxWeekdayVal > 0 ? weekdayNames[weekdayTotals.indexOf(maxWeekdayVal)] : 'Wed';

    return {
      totalContributions: Number(collection.contributionCalendar.totalContributions) || 0,
      totalCommitContributions:
        (Number(collection.totalCommitContributions) || 0) +
        (Number(collection.restrictedContributionsCount) || 0),
      currentStreak,
      longestStreak,
      heatmap: recentWeeks,
      fullHeatmap,
      monthlyTotals,
      bestMonth,
      bestDay
    };
  } catch (err) {
    return null;
  }
}

async function resolveActiveBranchAndHead(repoOwner, repoName, defaultBranch, preferredBranch, token, authorUsername = '', authorEmail = '') {
  const baseDefault = defaultBranch || 'main';
  const normalizedAuthor = String(authorUsername || '').trim().toLowerCase();
  const isExternalOwner = Boolean(normalizedAuthor) && String(repoOwner || '').toLowerCase() !== normalizedAuthor;
  const candidates = new Set();
  if (preferredBranch) candidates.add(preferredBranch);

  let pushEventBranch = '';
  let pushEventTime = 0;
  try {
    const events = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/events?per_page=30`,
      token
    );
    if (Array.isArray(events)) {
      const pushEv = events.find((ev) => {
        if (!ev || ev.type !== 'PushEvent' || !ev.payload || !ev.payload.ref) return false;
        if (!normalizedAuthor) return true;
        const actorLogin = ev.actor && ev.actor.login ? String(ev.actor.login).toLowerCase() : '';
        return actorLogin === normalizedAuthor;
      });
      if (pushEv) {
        pushEventBranch = String(pushEv.payload.ref).replace(/^refs\/heads\//, '').trim();
        pushEventTime = pushEv.created_at ? new Date(pushEv.created_at).getTime() : 0;
        if (pushEventBranch) candidates.add(pushEventBranch);
      }
    }
  } catch (e) {
    // Ignore if events endpoint is unavailable
  }

  candidates.add(baseDefault);

  try {
    const branches = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/branches?per_page=100`,
      token
    );
    if (Array.isArray(branches)) {
      for (const b of branches) {
        if (!b || !b.name) continue;
        candidates.add(b.name);
      }
    }
  } catch (e) {
    // Ignore if branches endpoint is unavailable
  }

  async function fetchBranchCommits(branch, authorParam) {
    const authorQs = authorParam ? `&author=${encodeURIComponent(authorParam)}` : '';
    const { data: commits, headers } = await githubFetchWithHeaders(
      `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/commits?sha=${encodeURIComponent(branch)}${authorQs}&per_page=1`,
      token
    );
    if (!Array.isArray(commits) || commits.length === 0) {
      return { commits: [], count: 0 };
    }
    const lastPageCount = parseLastPageFromLink(headers.get('link'));
    return {
      commits,
      count: lastPageCount && lastPageCount > 0 ? lastPageCount : commits.length
    };
  }

  let activeBranch = preferredBranch || pushEventBranch || baseDefault;
  let bestTime = -1;
  let latestCommitMessage = '';
  let latestCommitDate = null;
  let maxCommitCount = 0;

  function applyBranchResult(branch, result) {
    if (!result || !Array.isArray(result.commits) || result.commits.length === 0) return;
    if (result.count > maxCommitCount) {
      maxCommitCount = result.count;
    }
    const head = result.commits[0];
    if (head && head.commit) {
      const msg = String(head.commit.message || '').split('\n')[0].trim();
      const dateStr =
        (head.commit.committer && head.commit.committer.date) ||
        (head.commit.author && head.commit.author.date) ||
        '';
      const ts = dateStr ? new Date(dateStr).getTime() : 0;
      // If a recent PushEvent by this author targeted this branch, treat its event timestamp as a floor so rebased pushes still win
      const effectiveTs =
        pushEventBranch && branch === pushEventBranch && pushEventTime > ts ? pushEventTime : ts;
      const isPreferredTie =
        effectiveTs === bestTime &&
        ((pushEventBranch && branch === pushEventBranch) ||
          (preferredBranch && branch === preferredBranch));
      if (effectiveTs > bestTime || isPreferredTie) {
        bestTime = effectiveTs;
        activeBranch = branch;
        latestCommitMessage = msg;
        latestCommitDate = dateStr || null;
      }
    }
  }

  for (const branch of candidates) {
    try {
      let result = await fetchBranchCommits(branch, authorUsername);
      if (result.count === 0 && authorEmail) {
        result = await fetchBranchCommits(branch, authorEmail);
      }
      applyBranchResult(branch, result);
    } catch (e) {
      if (branch === preferredBranch || branch === baseDefault) {
        console.warn(`  Warning: Failed to read commits for ${repoOwner}/${repoName}@${branch}: ${e.message}`);
      }
    }
  }

  // Only on the user's own repos, fall back to unfiltered commits if no commits matched author username/email (e.g. unlinked git email)
  if (maxCommitCount === 0 && !isExternalOwner) {
    const fallbackBranches = Array.from(new Set([preferredBranch, baseDefault].filter(Boolean)));
    for (const branch of fallbackBranches) {
      try {
        const result = await fetchBranchCommits(branch, '');
        applyBranchResult(branch, result);
        if (maxCommitCount > 0) break;
      } catch (e) {
        // Ignore fallback failure
      }
    }
  }

  return {
    activeBranch,
    latestCommitMessage,
    latestCommitDate,
    commitCount: maxCommitCount
  };
}

async function main() {
  const profile = readJsonSafe(PROFILE_PATH, {});
  const overridesData = readJsonSafe(OVERRIDES_PATH, { repos: {} });
  const existingData = readJsonSafe(PROJECTS_PATH, { projects: [] });
  const prevProjectsMap = {};
  for (const prev of existingData.projects || []) {
    if (prev && prev.id) {
      prevProjectsMap[String(prev.id).toLowerCase()] = prev;
    }
  }
  const repoOverridesRaw = overridesData.repos || {};
  const repoOverrides = {};
  for (const [k, v] of Object.entries(repoOverridesRaw)) {
    repoOverrides[k] = v;
    repoOverrides[k.toLowerCase()] = v;
  }

  function getOverride(name) {
    if (!name) return {};
    return repoOverrides[name] || repoOverrides[String(name).toLowerCase()] || {};
  }

  const username =
    process.env.GITHUB_REPOSITORY_OWNER ||
    profile.githubUsername ||
    'naveenmariopereradev02';
  const patToken = process.env.PORTFOLIO_PAT || process.env.GH_PAT || '';
  const token = patToken || process.env.GITHUB_TOKEN || '';
  const ongoingThresholdDays = Number(profile.ongoingThresholdDays) || 90;
  const portfolioTopic = (profile.portfolioTopic || 'portfolio').toLowerCase();
  const requireTopic = Boolean(profile.requirePortfolioTopic);

  console.log(`Fetching repositories for @${username}...${patToken ? ' (Authenticated via PAT — Auto-detecting private repos)' : ''}`);

  let rawRepos = [];
  try {
    // If a Personal Access Token (PAT) is supplied, query /user/repos to automatically discover both public & private repos
    const apiEndpoint = patToken
      ? `https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member`
      : `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&sort=pushed`;

    rawRepos = (await githubFetch(apiEndpoint, token)) || [];
  } catch (err) {
    console.warn(`Could not reach GitHub API (${err.message}). Keeping existing projects.json.`);
    return;
  }

  if (token) {
    const existingFullNames = new Set(
      rawRepos.map((r) => String(r.full_name || `${(r.owner && r.owner.login) || username}/${r.name || ''}`).toLowerCase())
    );
    const seenUrls = new Set();
    for (const ov of Object.values(repoOverridesRaw)) {
      if (!ov || !ov.repoUrl || seenUrls.has(ov.repoUrl)) continue;
      seenUrls.add(ov.repoUrl);
      const match = String(ov.repoUrl).match(/github\.com\/([^/]+)\/([^/.]+)(?:\.git)?$/i);
      if (match) {
        const [, owner, repoName] = match;
        const targetFullName = `${owner}/${repoName}`.toLowerCase();
        if (!existingFullNames.has(targetFullName)) {
          try {
            const extraRepo = await githubFetch(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`,
              token
            );
            if (extraRepo && extraRepo.name) {
              // Remove any colliding fork/repo with the same name so override.repoUrl always takes precedence
              rawRepos = rawRepos.filter(
                (r) => String(r.name || '').toLowerCase() !== extraRepo.name.toLowerCase()
              );
              rawRepos.push(extraRepo);
              existingFullNames.add(targetFullName);
            } else {
              console.warn(`  Warning: Override repo ${owner}/${repoName} returned 404 (check PAT repo scope/access).`);
            }
          } catch (e) {
            console.warn(`  Warning: Failed to fetch override repo ${owner}/${repoName}: ${e.message}`);
          }
        }
      }
    }
  }

  // Filter out forks, archived repos, hidden repos, and the portfolio / profile README repo itself
  const selfRepoNames = new Set([
    username.toLowerCase(),
    `${username.toLowerCase()}.github.io`,
    'portfolio',
    'github-portfolio'
  ]);

  let candidateRepos = rawRepos.filter((r) => {
    const override = getOverride(r.name);
    if (override.hide === true) return false;
    if (override.forceInclude === true) return true;
    if (r.fork || r.archived) return false;
    if (selfRepoNames.has(r.name.toLowerCase())) return false;

    // Safety rule for private repos: auto-sync if tagged with portfolio topic, listed in overrides, OR previously listed on the portfolio
    if (r.private) {
      const topics = (r.topics || []).map((t) => t.toLowerCase());
      const isTagged = topics.includes(portfolioTopic);
      const isOverridden = Boolean(repoOverrides[r.name.toLowerCase()]);
      const wasPreviouslyListed = Boolean(prevProjectsMap[String(r.name || '').toLowerCase()]);
      if (!isTagged && !isOverridden && !wasPreviouslyListed && !profile.includeAllPrivate) {
        return false;
      }
    }
    return true;
  });

  if (requireTopic) {
    const taggedRepos = candidateRepos.filter((r) => {
      const topics = (r.topics || []).map((t) => t.toLowerCase());
      return topics.includes(portfolioTopic) || Boolean(repoOverrides[r.name.toLowerCase()]);
    });
    // Fallback to all candidateRepos if none are tagged yet so the site is never empty
    if (taggedRepos.length > 0) {
      candidateRepos = taggedRepos;
    } else {
      console.log(
        `No repos tagged with topic "${portfolioTopic}" yet; including all ${candidateRepos.length} public repos.`
      );
    }
  }

  const defaultPrivateMsg = 'Private Repository — Source code is currently private on GitHub. Direct repository access is restricted.';
  const fetchedProjects = [];

  const authorEmail = (profile.contact && profile.contact.email) || '';

  for (const repo of candidateRepos) {
    const override = getOverride(repo.name);
    const repoOwner = (repo.owner && repo.owner.login) || username;
    const isExternalOwner = String(repoOwner || '').toLowerCase() !== String(username || '').toLowerCase();
    const isPrivate = typeof override.isPrivate === 'boolean' ? override.isPrivate : Boolean(repo.private);
    const defaultBranch = repo.default_branch || 'main';

    // Resolve most active branch & authored commits (filters out collaborator pushes on shared repos)
    const branchMeta = await resolveActiveBranchAndHead(
      repoOwner,
      repo.name,
      defaultBranch,
      override.branch || '',
      token,
      username,
      authorEmail
    );
    const activeBranch = branchMeta.activeBranch || override.branch || defaultBranch;

    console.log(`Processing repo: ${repo.name} [${activeBranch}] (${isPrivate ? 'Private' : 'Public'})...`);

    // 1. Fetch README from active branch first, fallback to default branch
    let readmeRaw = null;
    try {
      readmeRaw = await githubFetch(
        `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repo.name)}/readme?ref=${encodeURIComponent(activeBranch)}`,
        token,
        'application/vnd.github.raw'
      );
      if (!readmeRaw && activeBranch !== defaultBranch) {
        readmeRaw = await githubFetch(
          `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repo.name)}/readme`,
          token,
          'application/vnd.github.raw'
        );
      }
    } catch (e) {
      if (activeBranch !== defaultBranch) {
        try {
          readmeRaw = await githubFetch(
            `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repo.name)}/readme`,
            token,
            'application/vnd.github.raw'
          );
        } catch (fallbackErr) {
          console.warn(`  Warning: Failed to read README for ${repo.name}`);
        }
      } else {
        console.warn(`  Warning: Failed to read README for ${repo.name}`);
      }
    }

    const { excerpt, highlights: readmeHighlights } = parseReadme(readmeRaw);

    // 2. Fetch Languages (bytes per language)
    let languages = {};
    try {
      languages =
        (await githubFetch(
          `https://api.github.com/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repo.name)}/languages`,
          token
        )) || {};
    } catch (e) {
      console.warn(`  Warning: Failed to read languages for ${repo.name}`);
    }

    if (Object.keys(languages).length === 0 && repo.language) {
      languages = { [repo.language]: 10000 };
    }

    // 3. Apply latest authored commit message & commit count (never retain collaborator counts on external-owner repos)
    const prevProj = prevProjectsMap[String(repo.name || '').toLowerCase()] || {};
    let latestCommitMessage = isExternalOwner
      ? (branchMeta.latestCommitMessage || override.latestCommitMessage || (branchMeta.latestCommitDate ? '' : prevProj.latestCommitMessage) || '')
      : (branchMeta.latestCommitMessage || override.latestCommitMessage || prevProj.latestCommitMessage || '');
    let latestCommitDate = branchMeta.latestCommitDate || null;
    const repoCommitCount = branchMeta.commitCount > 0
      ? Math.max(Number(override.commitCount) || 0, branchMeta.commitCount)
      : (isExternalOwner
          ? (Number(override.commitCount) || 0)
          : Math.max(Number(override.commitCount) || 0, Number(prevProj.commitCount) || 0));
    console.log(
      `  -> ${repoOwner}/${repo.name}@${activeBranch} | pushed=${latestCommitDate || (isExternalOwner ? 'author-none' : repo.pushed_at)} | commits=${repoCommitCount} | external=${isExternalOwner} | msg="${latestCommitMessage.slice(0, 60)}"`
    );

    const effectiveCreatedAt = override.createdAt || repo.created_at;
    const repoPushTime = new Date((isExternalOwner ? (latestCommitDate || '') : (latestCommitDate || repo.pushed_at || '')) || 0).getTime();
    const overridePushTime = override.pushedAt ? new Date(override.pushedAt).getTime() : 0;
    const effectivePushedAt = isExternalOwner
      ? (branchMeta.latestCommitDate || override.pushedAt || prevProj.pushedAt || repo.created_at)
      : (repoPushTime >= overridePushTime
          ? (latestCommitDate || repo.pushed_at || override.pushedAt)
          : override.pushedAt);

    // 4. Determine Ongoing vs Completed from effectivePushedAt (not teammate repo.pushed_at on external repos)
    const latestPushMs = new Date(effectivePushedAt || 0).getTime();
    const daysSincePush = Math.max(
      0,
      (Date.now() - latestPushMs) / (1000 * 60 * 60 * 24)
    );
    const isOngoing =
      typeof override.ongoing === 'boolean'
        ? override.ongoing
        : daysSincePush <= ongoingThresholdDays;

    const description =
      override.description ||
      excerpt ||
      repo.description ||
      'Software engineering project hosted on GitHub.';

    const highlights =
      Array.isArray(override.highlights) && override.highlights.length > 0
        ? override.highlights
        : readmeHighlights;

    const techStack =
      Array.isArray(override.techStack) && override.techStack.length > 0
        ? override.techStack
        : Array.from(new Set([...Object.keys(languages), ...(repo.topics || [])]));

    fetchedProjects.push({
      id: repo.name,
      name: repo.name,
      branch: activeBranch,
      title: override.title || repo.name.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      role: override.role || (isOngoing ? 'Active Development' : 'Creator & Maintainer'),
      description,
      readmeExcerpt: override.description || excerpt || repo.description || description,
      highlights,
      createdAt: effectiveCreatedAt,
      pushedAt: effectivePushedAt,
      latestCommitMessage,
      dateLabel: override.dateLabel || buildDateLabel(effectiveCreatedAt, effectivePushedAt, isOngoing),
      isOngoing,
      featured: typeof override.featured === 'boolean' ? override.featured : repo.stargazers_count > 0,
      isPrivate,
      privateMessage: override.privateMessage || (isPrivate ? defaultPrivateMsg : ''),
      htmlUrl: isPrivate ? '' : (override.htmlUrl || repo.html_url || `https://github.com/${repoOwner}/${repo.name}`),
      homepage: override.demoUrl || repo.homepage || '',
      screenshots: Array.isArray(override.screenshots) ? override.screenshots : [],
      topics: repo.topics || [],
      techStack,
      stars: repo.stargazers_count || 0,
      forks: repo.forks_count || 0,
      commitCount: repoCommitCount,
      primaryLanguage: repo.language || Object.keys(languages)[0] || 'Code',
      languages
    });
  }

  // Merge with existing CV projects in projects.json if those CV projects aren't on GitHub yet
  const fetchedIds = new Set(fetchedProjects.map((p) => p.id.toLowerCase()));
  const rawRepoNames = new Set(rawRepos.map((r) => String(r.name || '').toLowerCase()));
  const escapedUser = String(username || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownRepoUrlRe = new RegExp(`^https://github\\.com/${escapedUser}/([^/?#]+?)(?:\\.git)?/?$`, 'i');

  const preservedCvProjects = (existingData.projects || [])
    .filter((p) => {
      const override = getOverride(p.id);
      if (override.hide === true) return false;
      return !fetchedIds.has(p.id.toLowerCase());
    })
    .map((p) => {
      const override = getOverride(p.id);
      let effectivePrivate = typeof override.isPrivate === 'boolean' ? override.isPrivate : Boolean(p.isPrivate);
      if (typeof override.isPrivate !== 'boolean' && !effectivePrivate && rawRepos.length > 0) {
        const urlMatch = String(p.htmlUrl || '').trim().match(ownRepoUrlRe);
        if (urlMatch && !rawRepoNames.has(urlMatch[1].toLowerCase())) {
          effectivePrivate = true;
          console.log(`  Auto-marked "${p.id}" as Private (no longer returned by GitHub API).`);
        }
      }
      return {
        ...p,
        branch: override.branch || p.branch || 'main',
        title: override.title || p.title,
        role: override.role || p.role,
        description: override.description || p.description,
        readmeExcerpt: override.description || p.readmeExcerpt || p.description,
        highlights:
          Array.isArray(override.highlights) && override.highlights.length > 0
            ? override.highlights
            : p.highlights,
        techStack:
          Array.isArray(override.techStack) && override.techStack.length > 0
            ? override.techStack
            : p.techStack,
        pushedAt: override.pushedAt || p.pushedAt,
        createdAt: override.createdAt || p.createdAt,
        latestCommitMessage: override.latestCommitMessage || p.latestCommitMessage || '',
        dateLabel: override.dateLabel || p.dateLabel,
        stars: typeof override.stars === 'number' ? override.stars : (p.stars || 0),
        forks: typeof override.forks === 'number' ? override.forks : (p.forks || 0),
        commitCount: typeof override.commitCount === 'number' ? override.commitCount : (p.commitCount || 0),
        isOngoing: typeof override.ongoing === 'boolean' ? override.ongoing : Boolean(p.isOngoing),
        featured: typeof override.featured === 'boolean' ? override.featured : Boolean(p.featured),
        isPrivate: effectivePrivate,
        htmlUrl: effectivePrivate ? '' : (override.htmlUrl || p.htmlUrl || ''),
        screenshots:
          Array.isArray(override.screenshots) && override.screenshots.length > 0
            ? override.screenshots
            : (Array.isArray(p.screenshots) ? p.screenshots : []),
        privateMessage: override.privateMessage || (effectivePrivate ? (p.privateMessage || defaultPrivateMsg) : '')
      };
    });

  const allProjects = [...fetchedProjects, ...preservedCvProjects].sort((a, b) => {
    const createdDiff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    if (createdDiff !== 0) return createdDiff;
    return new Date(b.pushedAt || 0).getTime() - new Date(a.pushedAt || 0).getTime();
  });

  // Aggregate language byte statistics across all projects
  const langBytesMap = {};
  const langRepoCountMap = {};
  let totalBytes = 0;

  for (const proj of allProjects) {
    const langs = proj.languages || {};
    for (const [lang, bytes] of Object.entries(langs)) {
      const b = Number(bytes) || 0;
      if (b <= 0) continue;
      langBytesMap[lang] = (langBytesMap[lang] || 0) + b;
      langRepoCountMap[lang] = (langRepoCountMap[lang] || 0) + 1;
      totalBytes += b;
    }
  }

  const languagesSummary = Object.entries(langBytesMap)
    .sort((a, b) => b[1] - a[1])
    .map(([name, bytes]) => ({
      name,
      bytes,
      percentage: totalBytes > 0 ? Number(((bytes / totalBytes) * 100).toFixed(1)) : 0,
      repoCount: langRepoCountMap[name] || 1,
      color: getLanguageColor(name)
    }));

  const ongoingCount = allProjects.filter((p) => p.isOngoing).length;
  const completedCount = allProjects.length - ongoingCount;

  const gqlTelemetry = token ? await fetchUserContributionTelemetry(username, token) : null;
  const baseStats = profile.githubStats || {};
  const prevStats = existingData.githubStats || {};
  const baseCommits = parseStatNumber(baseStats.commits) || 0;
  const baseContribs = parseStatNumber(baseStats.contributions) || 0;
  const baseCurrentStreak = Number(baseStats.currentStreak) || 0;
  const baseLongestStreak = Number(baseStats.longestStreak) || 0;

  const totalForksNum = allProjects.reduce((sum, p) => sum + (Number(p.forks) || 0), 0);
  const totalStarsNum = allProjects.reduce((sum, p) => sum + (Number(p.stars) || 0), 0);
  const totalRepoCommits = allProjects.reduce((sum, p) => sum + (Number(p.commitCount) || 0), 0);

  const bestCommits = gqlTelemetry
    ? Math.max(totalRepoCommits, gqlTelemetry.totalCommitContributions)
    : (totalRepoCommits > 0 ? totalRepoCommits : baseCommits);
  const bestContribs =
    gqlTelemetry && gqlTelemetry.totalContributions > 0
      ? gqlTelemetry.totalContributions
      : Math.max(totalRepoCommits, baseContribs);

  const formatCompact = (num) => {
    if (num >= 1000) {
      return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K+`;
    }
    return `${num}+`;
  };

  const currentStreakVal = gqlTelemetry
    ? gqlTelemetry.currentStreak
    : baseCurrentStreak;
  const longestStreakVal = gqlTelemetry
    ? gqlTelemetry.longestStreak
    : baseLongestStreak;

  const githubStats = {
    totalForks: String(totalForksNum).padStart(2, '0'),
    totalStars: totalStarsNum,
    totalRepoCommits,
    totalContributions: bestContribs,
    commits: bestCommits > 0 ? `${bestCommits}+` : (baseStats.commits || '0+'),
    contributions: bestContribs > 0 ? formatCompact(bestContribs) : (baseStats.contributions || '0+'),
    currentStreak: currentStreakVal,
    longestStreak: longestStreakVal
  };

  const hasFreshGqlHeatmap = Boolean(
    gqlTelemetry && Array.isArray(gqlTelemetry.heatmap) && gqlTelemetry.heatmap.length > 0
  );
  const rawHeatmap = hasFreshGqlHeatmap
    ? gqlTelemetry.heatmap
    : Array.isArray(prevStats.heatmap) && prevStats.heatmap.length > 0
    ? prevStats.heatmap
    : null;

  if (rawHeatmap) {
    if (hasFreshGqlHeatmap) {
      // Exact real GitHub GraphQL contribution calendar (zero artificial inflation)
      githubStats.heatmap = rawHeatmap.map((week) =>
        (week || []).map((d) => ({
          date: d.date,
          count: Math.max(0, Number(d.count) || 0)
        }))
      );
    } else {
      const prevHeatmapMap = {};
      if (Array.isArray(prevStats.heatmap)) {
        for (const week of prevStats.heatmap) {
          for (const d of week || []) {
            if (d && d.date && Number(d.count) > 0) {
              prevHeatmapMap[d.date] = Math.max(prevHeatmapMap[d.date] || 0, Number(d.count));
            }
          }
        }
      }
      const repoPushDates = {};
      for (const p of allProjects) {
        for (const dt of [p.pushedAt, p.createdAt]) {
          if (!dt) continue;
          const dayKey = String(dt).slice(0, 10);
          repoPushDates[dayKey] = (repoPushDates[dayKey] || 0) + (p.isPrivate ? 6 : 4);
        }
      }
      githubStats.heatmap = rawHeatmap.map((week) =>
        (week || []).map((d) => ({
          date: d.date,
          count: Math.max(Number(d.count) || 0, repoPushDates[d.date] || 0, prevHeatmapMap[d.date] || 0)
        }))
      );
    }
  }

  const rawFullHeatmap =
    gqlTelemetry && Array.isArray(gqlTelemetry.fullHeatmap) && gqlTelemetry.fullHeatmap.length > 0
      ? gqlTelemetry.fullHeatmap
      : rawHeatmap;

  let wrappedFullHeatmap = [];
  if (Array.isArray(rawFullHeatmap) && rawFullHeatmap.length > 0) {
    let mappedWeeks;
    if (hasFreshGqlHeatmap) {
      mappedWeeks = rawFullHeatmap.map((week) => {
        const counts = [];
        for (let i = 0; i < 7; i++) {
          const d = (week || [])[i];
          counts.push(d && typeof d === 'object' ? Math.max(0, Number(d.count) || 0) : Math.max(0, Number(d) || 0));
        }
        return counts;
      });
    } else {
      const prevHeatmapMap = {};
      if (Array.isArray(prevStats.heatmap)) {
        for (const week of prevStats.heatmap) {
          for (const d of week || []) {
            if (d && d.date && Number(d.count) > 0) {
              prevHeatmapMap[d.date] = Math.max(prevHeatmapMap[d.date] || 0, Number(d.count));
            }
          }
        }
      }
      const repoPushDates = {};
      for (const p of allProjects) {
        for (const dt of [p.pushedAt, p.createdAt]) {
          if (!dt) continue;
          const dayKey = String(dt).slice(0, 10);
          repoPushDates[dayKey] = (repoPushDates[dayKey] || 0) + (p.isPrivate ? 6 : 4);
        }
      }
      mappedWeeks = rawFullHeatmap.map((week) => {
        const counts = [];
        for (let i = 0; i < 7; i++) {
          const d = (week || [])[i];
          if (d && d.date) {
            counts.push(Math.max(Number(d.count) || 0, repoPushDates[d.date] || 0, prevHeatmapMap[d.date] || 0));
          } else {
            counts.push(Number(d) || 0);
          }
        }
        return counts;
      });
    }
    if (mappedWeeks.length >= 52) {
      wrappedFullHeatmap = mappedWeeks.slice(-52);
    } else {
      const pad = Array.from({ length: 52 - mappedWeeks.length }, () => [0, 0, 0, 0, 0, 0, 0]);
      wrappedFullHeatmap = pad.concat(mappedWeeks);
    }
  } else {
    wrappedFullHeatmap = Array.from({ length: 52 }, () => [0, 0, 0, 0, 0, 0, 0]);
  }

  const prevWrapped = existingData.wrapped || {};
  let monthlyTotals =
    gqlTelemetry && Array.isArray(gqlTelemetry.monthlyTotals)
      ? gqlTelemetry.monthlyTotals
      : Array.isArray(prevWrapped.monthlyTotals) && prevWrapped.monthlyTotals.length === 12
      ? prevWrapped.monthlyTotals
      : null;

  let bestMonth = (gqlTelemetry && gqlTelemetry.bestMonth) || prevWrapped.bestMonth || '';
  let bestDay = (gqlTelemetry && gqlTelemetry.bestDay) || prevWrapped.bestDay || '';

  if ((!monthlyTotals || !bestMonth || !bestDay) && Array.isArray(githubStats.heatmap)) {
    const mNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const wdNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const mTotals = Array(12).fill(0);
    const wdTotals = Array(7).fill(0);
    for (const week of githubStats.heatmap) {
      for (const d of week || []) {
        if (!d || !d.date) continue;
        const dt = new Date(`${d.date}T00:00:00Z`);
        if (isNaN(dt.getTime())) continue;
        const cnt = Number(d.count) || 0;
        mTotals[dt.getUTCMonth()] += cnt;
        wdTotals[dt.getUTCDay()] += cnt;
      }
    }
    if (!monthlyTotals) monthlyTotals = mTotals;
    if (!bestMonth) {
      const maxM = Math.max(...monthlyTotals);
      bestMonth = maxM > 0 ? mNames[monthlyTotals.indexOf(maxM)] : 'September';
    }
    if (!bestDay) {
      const maxD = Math.max(...wdTotals);
      bestDay = maxD > 0 ? wdNames[wdTotals.indexOf(maxD)] : 'Wed';
    }
  }

  const wrappedCommits = bestCommits > 0 ? bestCommits : totalRepoCommits;
  let powerLevel = 'Explorer';
  let badge = 'Rising';
  if (wrappedCommits >= 1500) {
    powerLevel = 'Legend';
    badge = 'Top 1%';
  } else if (wrappedCommits >= 1000) {
    powerLevel = 'Architect';
    badge = 'Top 5%';
  } else if (wrappedCommits >= 500) {
    powerLevel = 'Ninja';
    badge = 'Top 10%';
  } else if (wrappedCommits >= 200) {
    powerLevel = 'Builder';
    badge = 'Top 20%';
  }

  const wrapped = {
    year: new Date().getUTCFullYear(),
    commits: wrappedCommits,
    longestStreak: longestStreakVal,
    activeStreak: currentStreakVal,
    stars: totalStarsNum,
    bestMonth: bestMonth || 'September',
    bestDay: bestDay || 'Wed',
    monthlyTotals: monthlyTotals || Array(12).fill(0),
    powerLevel,
    badge,
    fullHeatmap: wrappedFullHeatmap
  };

  const { generatedAt: _prevGeneratedAt, ...prevComparable } = existingData || {};
  const nextComparable = {
    username,
    totalRepos: allProjects.length,
    ongoingCount,
    completedCount,
    githubStats,
    wrapped,
    languagesSummary,
    projects: allProjects
  };

  if (JSON.stringify(prevComparable) === JSON.stringify(nextComparable)) {
    console.log('No project or stat changes detected; keeping existing projects.json.');
    return;
  }

  const output = {
    generatedAt: new Date().toISOString(),
    ...nextComparable
  };

  fs.writeFileSync(PROJECTS_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    `Successfully wrote projects.json with ${allProjects.length} projects and ${languagesSummary.length} languages.`
  );
}

main().catch((err) => {
  console.error('Error in fetch-projects.js:', err);
  process.exit(1);
});

