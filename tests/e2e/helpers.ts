import { expect, type Page } from '@playwright/test';

export interface ErrorMonitor {
  errors: string[];
  detach: () => void;
}

export interface LiveTelemetry {
  frame: number;
  round: number;
  phase: string;
  match: number;
  scoreBlue: number;
  scoreRed: number;
  countdown: number;
  camX: number;
  camY: number;
  camZoom: number;
  camShake: number;
  raw: Record<string, string | null>;
}

export interface BoxRect {
  x: number;
  y: number;
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface RegionMetrics {
  liveApp: BoxRect | null;
  topHud: BoxRect | null;
  arena: BoxRect | null;
  bottomSafe: BoxRect | null;
  canvas: BoxRect | null;
  legend: BoxRect | null;
  summary: BoxRect | null;
  summaryVisible: boolean;
  scrollWidth: number;
  scrollHeight: number;
  innerWidth: number;
  innerHeight: number;
}

export interface CanvasMetrics {
  width: number;
  height: number;
  topLeftRgb: [number, number, number];
  topLeftLuminance: number;
  uniqueColorSampleCount: number;
  nonBackgroundPixelShare: number;
  signature: string;
  topBandSignature: string;
}

export interface RafPacingMetrics {
  count: number;
  fps: number;
  maxGapMs: number;
  minGapMs: number;
  elapsedMs: number;
  dataFrameAdvances: number;
  startFrame: number | null;
  lastFrame: number | null;
}

export interface TopHudMetrics {
  text: string;
  hpValues: number[];
  hpPercentages: number[];
  timerValue: number | null;
  mvpText: string;
  overflowingChildren: number;
}

export interface NextMatchCapture {
  initialMatch: number;
  roundsSeen: number[];
  summaryObserved: boolean;
  summaryText: string;
  summaryVisible: boolean;
  countdownSamples: number[];
  scoreBlueAtSummary: number;
  scoreRedAtSummary: number;
  nextMatch: number;
  nextMatchRound: number;
  nextMatchPhase: string;
  nextMatchScoreBlue: number;
  nextMatchScoreRed: number;
  summaryHiddenAfter: boolean;
  summaryDurationMs: number;
}

export function attachErrorMonitors(page: Page): ErrorMonitor {
  const errors: string[] = [];

  const onPageError = (err: Error): void => {
    errors.push(`pageerror: ${err.message}`);
  };

  const onConsole = (msg: { type: () => string; text: () => string; location: () => { url: string } }): void => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url ?? '';
    if (url.endsWith('/favicon.ico')) return;
    errors.push(`console.error: ${msg.text()}`);
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);

  return {
    errors,
    detach: () => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
    },
  };
}

function normalizeUrl(query: string): string {
  if (!query) return '/';
  if (query.startsWith('/')) return query;
  if (query.startsWith('?') || query.startsWith('#')) return `/${query}`;
  return `/?${query}`;
}

export async function gotoLiveMode(page: Page, query = '?mode=live'): Promise<void> {
  await page.goto(normalizeUrl(query));
  const liveApp = page.locator('#live-app[data-mode="live"]');
  const liveCanvas = page.locator('#live-canvas');
  await expect(liveApp).toBeVisible();
  await expect(liveCanvas).toBeVisible();
  await expect
    .poll(async () => {
      const t = await readTelemetry(page);
      return Number.isFinite(t.frame) ? t.frame : 0;
    })
    .toBeGreaterThan(0);
}

export async function gotoOriginalMode(page: Page, query = ''): Promise<void> {
  await page.goto(normalizeUrl(query));
  const gameCanvas = page.locator('#game[data-ready="true"]');
  await expect(gameCanvas).toBeVisible();
}

export async function readTelemetry(page: Page): Promise<LiveTelemetry> {
  const raw = await page.evaluate(() => {
    const keys = [
      'data-frame',
      'data-round',
      'data-phase',
      'data-match',
      'data-score-blue',
      'data-score-red',
      'data-countdown',
      'data-cam-x',
      'data-cam-y',
      'data-cam-zoom',
      'data-cam-shake',
    ];
    const sources = [
      document.querySelector('#live-app'),
      document.querySelector('[data-region="arena"]'),
      document.querySelector('#live-canvas'),
    ];
    const result: Record<string, string | null> = {};
    for (const key of keys) {
      let val: string | null = null;
      for (const el of sources) {
        if (el && el.hasAttribute(key)) {
          val = el.getAttribute(key);
          break;
        }
      }
      result[key] = val;
    }
    return result;
  });

  const num = (key: string): number => {
    const v = raw[key];
    if (v === null || v.trim() === '') return Number.NaN;
    return Number(v);
  };

  return {
    frame: num('data-frame'),
    round: num('data-round'),
    phase: raw['data-phase'] ?? '',
    match: num('data-match'),
    scoreBlue: num('data-score-blue'),
    scoreRed: num('data-score-red'),
    countdown: num('data-countdown'),
    camX: num('data-cam-x'),
    camY: num('data-cam-y'),
    camZoom: num('data-cam-zoom'),
    camShake: num('data-cam-shake'),
    raw,
  };
}

export async function getRegionMetrics(page: Page): Promise<RegionMetrics> {
  return page.evaluate(() => {
    const toBox = (el: Element | null): BoxRect | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
        right: r.right,
        bottom: r.bottom,
      };
    };

    const summaryEl = document.querySelector<HTMLElement>('[data-live-summary]');
    let summaryVisible = false;
    if (summaryEl) {
      const style = window.getComputedStyle(summaryEl);
      const r = summaryEl.getBoundingClientRect();
      summaryVisible =
        !summaryEl.hidden &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number.parseFloat(style.opacity || '1') > 0 &&
        r.width > 0 &&
        r.height > 0;
    }

    return {
      liveApp: toBox(document.querySelector('#live-app')),
      topHud: toBox(document.querySelector('[data-region="top-hud"]')),
      arena: toBox(document.querySelector('[data-region="arena"]')),
      bottomSafe: toBox(document.querySelector('[data-region="bottom-safe"]')),
      canvas: toBox(document.querySelector('#live-canvas')),
      legend: toBox(document.querySelector('[data-live-legend]')),
      summary: toBox(summaryEl),
      summaryVisible,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
}

export async function sampleCanvasMetrics(page: Page, selector = '#live-canvas'): Promise<CanvasMetrics> {
  return page.evaluate((sel) => {
    const canvas = document.querySelector<HTMLCanvasElement>(sel);
    if (!canvas) {
      throw new Error(`Canvas not found for selector: ${sel}`);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error(`2D context unavailable for selector: ${sel}`);
    }
    const width = canvas.width;
    const height = canvas.height;
    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;

    const topLeftRgb: [number, number, number] = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
    const topLeftLuminance =
      (0.2126 * topLeftRgb[0] + 0.7152 * topLeftRgb[1] + 0.0722 * topLeftRgb[2]) / 255;

    const gridCols = 48;
    const gridRows = 48;
    const distinct = new Set<string>();
    let nonBgCount = 0;
    let totalSamples = 0;

    for (let gy = 0; gy < gridRows; gy++) {
      const py = Math.min(height - 1, Math.floor(((gy + 0.5) / gridRows) * height));
      for (let gx = 0; gx < gridCols; gx++) {
        const px = Math.min(width - 1, Math.floor(((gx + 0.5) / gridCols) * width));
        const idx = (py * width + px) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const qr = r >> 2;
        const qg = g >> 2;
        const qb = b >> 2;
        distinct.add(`${qr},${qg},${qb}`);
        const dist =
          Math.abs(r - topLeftRgb[0]) + Math.abs(g - topLeftRgb[1]) + Math.abs(b - topLeftRgb[2]);
        if (dist > 6) nonBgCount++;
        totalSamples++;
      }
    }

    const sigParts: number[] = [];
    const topBandParts: number[] = [];
    for (let sy = 0; sy < 24; sy++) {
      const py = Math.min(height - 1, Math.floor(((sy + 0.5) / 24) * height));
      for (let sx = 0; sx < 24; sx++) {
        const px = Math.min(width - 1, Math.floor(((sx + 0.5) / 24) * width));
        const idx = (py * width + px) * 4;
        const val = ((data[idx] >> 3) << 10) | ((data[idx + 1] >> 3) << 5) | (data[idx + 2] >> 3);
        sigParts.push(val);
        if (sy < 8) {
          topBandParts.push(val);
        }
      }
    }

    return {
      width,
      height,
      topLeftRgb,
      topLeftLuminance,
      uniqueColorSampleCount: distinct.size,
      nonBackgroundPixelShare: totalSamples > 0 ? nonBgCount / totalSamples : 0,
      signature: sigParts.join(','),
      topBandSignature: topBandParts.join(','),
    };
  }, selector);
}

export function sanitizeLegendForCommentTokens(text: string): string {
  return text
    .replace(/\b1\s*[–\-~]\s*10\b/g, ' ')
    .replace(/\b30\s*[–\-~]\s*100\b/g, ' ')
    .replace(/\b200\+/g, ' ')
    .replace(/\b\d+\s*(?:xu|giây|s|lần|hit)\b/gi, ' ');
}

export function expectLegendCommentRule(text: string): void {
  expect(text).toMatch(/Bình\s*luận|Comment|Chat|Chọn\s*phe/i);
  const sanitized = sanitizeLegendForCommentTokens(text);
  expect(sanitized).toMatch(/(?:^|[\s"'“”(\[\-\/|,:=])1(?:$|[\s"'“”)\]\-\/|,:=.])/);
  expect(sanitized).toMatch(/(?:^|[\s"'“”(\[\-\/|,:=])2(?:$|[\s"'“”)\]\-\/|,:=.])/);
  expect(text).toMatch(/đỏ/i);
  expect(text).toMatch(/xanh/i);
}

export async function measureRafPacing(page: Page, durationMs = 3000): Promise<RafPacingMetrics> {
  return page.evaluate(
    (ms) =>
      new Promise<RafPacingMetrics>((resolve) => {
        const readDataFrame = (): number | null => {
          const el =
            document.querySelector('#live-app') ??
            document.querySelector('[data-region="arena"]') ??
            document.querySelector('#live-canvas') ??
            document.querySelector('#game');
          if (!el || !el.hasAttribute('data-frame')) return null;
          const n = Number(el.getAttribute('data-frame'));
          return Number.isFinite(n) ? n : null;
        };

        const timestamps: number[] = [];
        const start = performance.now();
        const startFrame = readDataFrame();
        let prevDataFrame = startFrame;
        let dataFrameAdvances = 0;

        function tick(now: number): void {
          timestamps.push(now);
          const curDataFrame = readDataFrame();
          if (curDataFrame !== null) {
            if (prevDataFrame !== null && curDataFrame !== prevDataFrame) {
              dataFrameAdvances +=
                curDataFrame > prevDataFrame
                  ? curDataFrame - prevDataFrame
                  : curDataFrame <= 10
                    ? Math.max(1, curDataFrame)
                    : 1;
            }
            prevDataFrame = curDataFrame;
          }
          if (now - start >= ms) {
            let maxGapMs = 0;
            let minGapMs = Number.POSITIVE_INFINITY;
            for (let i = 1; i < timestamps.length; i++) {
              const gap = timestamps[i] - timestamps[i - 1];
              if (gap > maxGapMs) maxGapMs = gap;
              if (gap < minGapMs) minGapMs = gap;
            }
            const elapsedMs = timestamps.length > 1 ? timestamps[timestamps.length - 1] - timestamps[0] : 0;
            const intervals = Math.max(0, timestamps.length - 1);
            const fps = elapsedMs > 0 ? (intervals / elapsedMs) * 1000 : 0;
            resolve({
              count: timestamps.length,
              fps,
              maxGapMs,
              minGapMs: intervals > 0 ? minGapMs : 0,
              elapsedMs,
              dataFrameAdvances,
              startFrame,
              lastFrame: prevDataFrame,
            });
            return;
          }
          requestAnimationFrame(tick);
        }

        requestAnimationFrame(tick);
      }),
    durationMs,
  );
}

export async function readTopHudMetrics(page: Page): Promise<TopHudMetrics> {
  return page.evaluate(() => {
    const topHud = document.querySelector<HTMLElement>('[data-region="top-hud"]');
    if (!topHud) {
      throw new Error('Missing [data-region="top-hud"]');
    }
    const hudRect = topHud.getBoundingClientRect();
    const text = topHud.innerText ?? '';

    const hpValues: number[] = [];
    const hpPercentages: number[] = [];

    const progressBars = Array.from(topHud.querySelectorAll<HTMLElement>('[role="progressbar"]'));
    for (const bar of progressBars) {
      const label = (bar.getAttribute('aria-label') ?? '').toLowerCase();
      const max = Number(bar.getAttribute('aria-valuemax') ?? '1000');
      const now = Number(bar.getAttribute('aria-valuenow') ?? 'NaN');
      if (label.includes('máu') || label.includes('hp') || label.includes('leben') || max === 1000) {
        if (Number.isFinite(now)) {
          hpValues.push(now);
          hpPercentages.push(max > 0 ? (now / max) * 100 : 0);
        }
      }
    }

    if (hpValues.length === 0) {
      const hpMatches = Array.from(text.matchAll(/(\d+)\s*\/\s*1000/g));
      for (const m of hpMatches) {
        const val = Number(m[1]);
        hpValues.push(val);
        hpPercentages.push((val / 1000) * 100);
      }
    }

    if (hpPercentages.length === 0) {
      let fills = Array.from(
        topHud.querySelectorAll<HTMLElement>(
          '[data-hp-fill], .live-hp-fill, .health-fill, [class*="hp-fill" i], [class*="health-fill" i]',
        ),
      );
      if (fills.length === 0) {
        const barChildFills = Array.from(
          topHud.querySelectorAll<HTMLElement>(
            '[class*="hp-bar" i] > div, [class*="hp-bar" i] > span, [class*="health-bar" i] > div, .live-hp-bar > div, .live-hp-bar > span',
          ),
        );
        if (barChildFills.length > 0) {
          const preferred = barChildFills.filter(
            (el) => el.style.width.endsWith('%') || /fill/i.test(el.className),
          );
          fills = preferred.length > 0 ? preferred : barChildFills;
        }
      }
      if (fills.length === 0) {
        fills = Array.from(topHud.querySelectorAll<HTMLElement>('[id*="health" i]')).filter(
          (el) => el.style.width.endsWith('%') || el.children.length === 0,
        );
      }
      for (const fill of fills) {
        const widthAttr = fill.style.width;
        if (widthAttr.endsWith('%')) {
          const pct = Number.parseFloat(widthAttr);
          if (Number.isFinite(pct)) hpPercentages.push(pct);
        } else {
          const parent = fill.parentElement;
          if (parent) {
            const pWidth = parent.getBoundingClientRect().width;
            const fWidth = fill.getBoundingClientRect().width;
            if (pWidth > 0) hpPercentages.push((fWidth / pWidth) * 100);
          }
        }
      }
    }

    let timerValue: number | null = null;
    const timerCandidates = Array.from(
      topHud.querySelectorAll<HTMLElement>(
        '[data-live-timer], [data-timer], #live-timer, #timer, [class*="timer" i], [id*="timer" i]',
      ),
    );
    const parseTimerText = (raw: string): number | null => {
      const sanitized = raw
        .replace(/Hiệp\s*\d+/gi, ' ')
        .replace(/\d+\s*\/\s*1000/g, ' ')
        .trim();
      const m = sanitized.match(/\b(\d{1,2})\b/);
      if (!m) return null;
      const parsed = Number.parseInt(m[1], 10);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 99 ? parsed : null;
    };
    for (const timerEl of timerCandidates) {
      const leaves = Array.from(timerEl.querySelectorAll<HTMLElement>('*')).filter(
        (el) => el.children.length === 0,
      );
      for (const leaf of leaves) {
        const parsed = parseTimerText(leaf.innerText || leaf.textContent || '');
        if (parsed !== null) {
          timerValue = parsed;
          break;
        }
      }
      if (timerValue !== null) break;
      const parsed = parseTimerText(timerEl.innerText || timerEl.textContent || '');
      if (parsed !== null) {
        timerValue = parsed;
        break;
      }
    }

    if (timerValue === null) {
      const hudCenterX = hudRect.left + hudRect.width / 2;
      const excludedMetaPattern = /score|hp|health|mvp|round|hiep|pip|win|mau/i;
      const excludedTextPattern = /Hiệp|\/1000|MVP/i;
      const hasExcludedMeta = (el: HTMLElement): boolean => {
        let cur: HTMLElement | null = el;
        while (cur && cur !== topHud) {
          const attrNames = cur.getAttributeNames().join(' ');
          const meta = `${cur.id} ${cur.className} ${attrNames}`;
          if (excludedMetaPattern.test(meta)) return true;
          cur = cur.parentElement;
        }
        return false;
      };

      const elementCandidates: Array<{
        value: number;
        twoDigits: boolean;
        centerDist: number;
      }> = [];

      for (const el of Array.from(topHud.querySelectorAll<HTMLElement>('*'))) {
        if (el.children.length > 0) continue;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (hasExcludedMeta(el)) continue;

        const raw = (el.innerText ?? el.textContent ?? '').trim();
        if (!/^\d{1,2}$/.test(raw)) continue;
        const parentText = (el.parentElement?.innerText ?? '').trim();
        if (excludedTextPattern.test(raw) || excludedTextPattern.test(parentText)) continue;

        const value = Number(raw);
        if (value >= 0 && value <= 99) {
          const centerX = r.left + r.width / 2;
          elementCandidates.push({
            value,
            twoDigits: raw.length === 2,
            centerDist: Math.abs(centerX - hudCenterX),
          });
        }
      }

      if (elementCandidates.length > 0) {
        elementCandidates.sort((a, b) => {
          const aCentered = a.centerDist <= hudRect.width * 0.2 ? 0 : 1;
          const bCentered = b.centerDist <= hudRect.width * 0.2 ? 0 : 1;
          if (aCentered !== bCentered) return aCentered - bCentered;
          if (a.twoDigits !== b.twoDigits) return a.twoDigits ? -1 : 1;
          return a.centerDist - b.centerDist;
        });
        timerValue = elementCandidates[0].value;
      } else {
        const sanitizedText = text
          .replace(/Hiệp\s*\d+/gi, ' ')
          .replace(/\d+\s*\/\s*1000/g, ' ');
        const tokens = sanitizedText
          .split(/\s+/)
          .map((s) => s.trim())
          .filter((s) => /^\d{1,2}$/.test(s));
        const twoDigit = tokens.find((s) => s.length === 2);
        const picked = twoDigit ?? tokens[0];
        if (picked !== undefined) {
          const parsed = Number(picked);
          if (parsed >= 0 && parsed <= 99) timerValue = parsed;
        }
      }
    }

    let mvpText = '';
    const mvpEl = topHud.querySelector<HTMLElement>('[data-live-mvp], #live-mvp');
    if (mvpEl) {
      mvpText = mvpEl.innerText ?? mvpEl.textContent ?? '';
    } else {
      const candidates = Array.from(topHud.querySelectorAll<HTMLElement>('*')).filter((el) =>
        /mvp/i.test(el.textContent ?? ''),
      );
      if (candidates.length > 0) {
        mvpText = candidates[candidates.length - 1].innerText ?? '';
      }
    }

    let overflowingChildren = 0;
    const descendants = Array.from(topHud.querySelectorAll<HTMLElement>('*'));
    for (const child of descendants) {
      const style = window.getComputedStyle(child);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = child.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (
        r.top < hudRect.top - 2 ||
        r.bottom > hudRect.bottom + 2 ||
        r.left < hudRect.left - 2 ||
        r.right > hudRect.right + 2
      ) {
        overflowingChildren++;
      }
    }

    return {
      text,
      hpValues,
      hpPercentages,
      timerValue,
      mvpText,
      overflowingChildren,
    };
  });
}

export async function waitForCameraShake(
  page: Page,
  maxWaitMs = 35_000,
): Promise<{ peakShake: number; observedAtMs: number; decayedToZero: boolean }> {
  return page.evaluate(
    (timeout) =>
      new Promise<{ peakShake: number; observedAtMs: number; decayedToZero: boolean }>((resolve) => {
        const start = performance.now();
        let peakShake = 0;
        let observedAtMs = -1;
        let decayedToZero = false;

        const readShake = (): number => {
          const sources = [
            document.querySelector('#live-app'),
            document.querySelector('[data-region="arena"]'),
            document.querySelector('#live-canvas'),
          ];
          for (const el of sources) {
            if (el && el.hasAttribute('data-cam-shake')) {
              const n = Number(el.getAttribute('data-cam-shake'));
              if (Number.isFinite(n)) return n;
            }
          }
          return 0;
        };

        function check(): void {
          const elapsed = performance.now() - start;
          const shake = readShake();
          if (shake > 0) {
            if (observedAtMs < 0) observedAtMs = elapsed;
            if (shake > peakShake) peakShake = shake;
          } else if (observedAtMs >= 0 && shake === 0) {
            decayedToZero = true;
            resolve({ peakShake, observedAtMs, decayedToZero });
            return;
          }
          if (elapsed >= timeout) {
            resolve({ peakShake, observedAtMs, decayedToZero });
            return;
          }
          requestAnimationFrame(check);
        }

        requestAnimationFrame(check);
      }),
    maxWaitMs,
  );
}

export async function waitForNextMatch(page: Page, timeoutMs = 330_000): Promise<NextMatchCapture> {
  const start = Date.now();
  const initial = await readTelemetry(page);
  const initialMatch = Number.isFinite(initial.match) ? initial.match : 1;
  const roundsSeen = new Set<number>();
  if (Number.isFinite(initial.round)) roundsSeen.add(initial.round);

  let summaryObserved = false;
  let summaryEnteredAt = 0;
  let summaryText = '';
  let summaryVisible = false;
  const countdownSamples: number[] = [];
  let scoreBlueAtSummary = 0;
  let scoreRedAtSummary = 0;

  while (Date.now() - start < timeoutMs) {
    const t = await readTelemetry(page);
    if (Number.isFinite(t.round)) roundsSeen.add(t.round);

    if (t.phase === 'summary') {
      if (!summaryObserved) {
        summaryObserved = true;
        summaryEnteredAt = Date.now();
        scoreBlueAtSummary = t.scoreBlue;
        scoreRedAtSummary = t.scoreRed;
        const regions = await getRegionMetrics(page);
        summaryVisible = regions.summaryVisible;
        summaryText = (await page.locator('[data-live-summary]').innerText().catch(() => '')) ?? '';
      }
      if (Number.isFinite(t.countdown)) {
        if (
          countdownSamples.length === 0 ||
          countdownSamples[countdownSamples.length - 1] !== t.countdown
        ) {
          countdownSamples.push(t.countdown);
        }
      }
    } else if (summaryObserved && t.phase === 'fighting' && t.match > initialMatch) {
      const regions = await getRegionMetrics(page);
      return {
        initialMatch,
        roundsSeen: Array.from(roundsSeen).sort((a, b) => a - b),
        summaryObserved,
        summaryText,
        summaryVisible,
        countdownSamples,
        scoreBlueAtSummary,
        scoreRedAtSummary,
        nextMatch: t.match,
        nextMatchRound: t.round,
        nextMatchPhase: t.phase,
        nextMatchScoreBlue: t.scoreBlue,
        nextMatchScoreRed: t.scoreRed,
        summaryHiddenAfter: !regions.summaryVisible,
        summaryDurationMs: Date.now() - summaryEnteredAt,
      };
    }

    await page.waitForTimeout(150);
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for match transition (summaryObserved=${summaryObserved})`,
  );
}
