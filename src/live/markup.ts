import rules from '../data/rules.json';
import { loadStage } from '../platform/stage';
import type { Theme } from '../platform/theme';
import { DEFAULT_STAGE, isStageId, type StageId } from '../render/stages';

export interface LiveOptions {
  stage: StageId;
  theme: Theme;
}

export function isLiveMode(search: string): boolean {
  return new URLSearchParams(search).get('mode') === 'live';
}

export function isTestMode(search: string): boolean {
  return new URLSearchParams(search).get('test') === '1';
}

export function parseLiveOptions(search: string): LiveOptions {
  const params = new URLSearchParams(search);
  const rawStage = params.get('stage');
  const rawTheme = params.get('theme');
  return {
    stage: isStageId(rawStage) ? rawStage : DEFAULT_STAGE,
    theme: rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : 'dark',
  };
}

function readStoredStage(): StageId {
  try {
    return loadStage();
  } catch {
    return DEFAULT_STAGE;
  }
}

function readStoredTheme(): Theme {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem('stickman.theme');
      if (stored === 'light' || stored === 'dark') return stored;
    }
  } catch {
    // Storage denied or unavailable: fall back to live mode dark default.
  }
  return 'dark';
}

export function resolveLiveOptions(search: string): LiveOptions {
  const params = new URLSearchParams(search);
  const rawStage = params.get('stage');
  const rawTheme = params.get('theme');
  return {
    stage: isStageId(rawStage) ? rawStage : readStoredStage(),
    theme: rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : readStoredTheme(),
  };
}

export function formatRoundLabel(roundNumber: number): string {
  return `Hiệp ${String(Math.max(1, Math.trunc(roundNumber))).padStart(2, '0')}`;
}

export function formatMatchLabel(matchNumber: number): string {
  return `Trận ${Math.max(1, Math.trunc(matchNumber))}`;
}

export function formatSummaryWinner(winner: 0 | 1 | 'draw' | null): string {
  if (winner === 0) return 'XANH THẮNG TRẬN!';
  if (winner === 1) return 'ĐỎ THẮNG TRẬN!';
  return 'TRẬN HÒA!';
}

export function formatCountdownText(seconds: number): string {
  return `Trận tiếp theo sau ${Math.max(0, Math.ceil(seconds))}s`;
}

function roundPipsMarkup(): string {
  return Array.from({ length: rules.winsRequired }, () => '<span class="live-pip"></span>').join('');
}

const legendMarkup = `<section class="live-legend-card" data-live-legend aria-label="Bảng chú thích quà tặng">
      <div class="live-legend-header">
        <h2 class="live-legend-title">Bảng chú thích quà tặng</h2>
        <span class="live-legend-badge">Tương tác TikTok LIVE</span>
      </div>
      <ul class="live-legend-list">
        <li class="live-legend-item">
          <span class="live-rule-tag live-tag-comment">Bình luận</span>
          <div class="live-rule-body">
            <strong>Bình luận "1" / "2" (hoặc "đỏ" / "xanh")</strong>
            <span>Chọn phe và tăng nhẹ năng lượng phe tương ứng.</span>
          </div>
        </li>
        <li class="live-legend-item">
          <span class="live-rule-tag live-tag-like">Thả tim</span>
          <div class="live-rule-body">
            <strong>Thả tim (Like)</strong>
            <span>Tích thanh năng lượng chung → buff tốc độ / hồi máu khi đầy.</span>
          </div>
        </li>
        <li class="live-legend-item">
          <span class="live-rule-tag live-tag-small">1–10 xu</span>
          <div class="live-rule-body">
            <strong>Quà nhỏ (1–10 xu, vd. Hoa hồng)</strong>
            <span>Kích hoạt combo 7 đòn / sét đánh / hồi máu.</span>
          </div>
        </li>
        <li class="live-legend-item">
          <span class="live-rule-tag live-tag-medium">30–100 xu</span>
          <div class="live-rule-body">
            <strong>Quà vừa (30–100 xu)</strong>
            <span>Biến hình Siêu Cấp / Hào quang 15s (Super Form / Aura — tăng sát thương &amp; tốc độ) + tên người tặng.</span>
          </div>
        </li>
        <li class="live-legend-item">
          <span class="live-rule-tag live-tag-large">200+ xu</span>
          <div class="live-rule-body">
            <strong>Quà lớn (200+ xu)</strong>
            <span>Anime Cut-in (avatar + tên người tặng) + Tia Năng Lượng / Thiên Thạch Tuyệt Kỹ (Đọ Chưởng / Beam Clash nếu cả 2 phe cùng tung).</span>
          </div>
        </li>
      </ul>
    </section>`;

export const simulatorMarkup = `<section class="live-sim-panel" data-live-simulator aria-label="Bảng mô phỏng tương tác TikTok LIVE">
      <div class="live-sim-header">
        <div class="live-sim-heading">
          <h2 class="live-sim-title">Bảng mô phỏng TikTok LIVE</h2>
          <span class="live-sim-hint">Chọn phe mục tiêu rồi nhấn nút kích hoạt kỹ năng</span>
        </div>
        <div class="live-sim-toolbar">
          <div class="live-sim-faction-group" role="group" aria-label="Chọn phe mục tiêu">
            <button type="button" class="live-sim-faction-btn live-sim-faction-blue is-active" data-sim-faction="blue" aria-pressed="true">Phe Xanh (2)</button>
            <button type="button" class="live-sim-faction-btn live-sim-faction-red" data-sim-faction="red" aria-pressed="false">Phe Đỏ (1)</button>
          </div>
          <button type="button" class="live-sim-btn live-sim-mute" data-sim-action="toggle-mute" aria-pressed="false">Âm thanh: Bật</button>
        </div>
      </div>

      <div class="live-sim-groups">
        <div class="live-sim-group">
          <span class="live-sim-group-label">Bình luận &amp; Thả tim</span>
          <div class="live-sim-row live-sim-row-4">
            <button type="button" class="live-sim-btn live-sim-blue" data-sim-action="comment-blue">Bình luận Xanh ("2")</button>
            <button type="button" class="live-sim-btn live-sim-red" data-sim-action="comment-red">Bình luận Đỏ ("1")</button>
            <button type="button" class="live-sim-btn live-sim-special" data-sim-action="like-burst">Thả tim (+25%)</button>
            <button type="button" class="live-sim-btn live-sim-special" data-sim-action="like-full">Spam Thả tim (Đầy thanh)</button>
          </div>
        </div>

        <div class="live-sim-group">
          <span class="live-sim-group-label">Quà nhỏ (1–10 xu) &amp; Quà vừa (30–100 xu)</span>
          <div class="live-sim-row live-sim-row-4">
            <button type="button" class="live-sim-btn live-sim-special" data-sim-action="small-combo">Combo 7 đòn</button>
            <button type="button" class="live-sim-btn live-sim-special" data-sim-action="small-lightning">Sét đánh</button>
            <button type="button" class="live-sim-btn live-sim-heal" data-sim-action="small-heal">Hồi máu</button>
            <button type="button" class="live-sim-btn live-sim-revenge" data-sim-action="medium-super">Super Form 15s</button>
          </div>
        </div>

        <div class="live-sim-group">
          <span class="live-sim-group-label">Quà lớn (200+ xu) &amp; Đọ Chưởng</span>
          <div class="live-sim-row live-sim-row-3">
            <button type="button" class="live-sim-btn live-sim-ult" data-sim-action="large-beam">Cut-in + Tia Năng Lượng</button>
            <button type="button" class="live-sim-btn live-sim-ult" data-sim-action="large-meteor">Cut-in + Thiên Thạch</button>
            <button type="button" class="live-sim-btn live-sim-clash" data-sim-action="beam-clash">Đọ Chưởng (2 Phe)</button>
          </div>
        </div>
      </div>
    </section>`;

function renderLiveMarkup(bottomContent: string): string {
  return `
<div id="live-app" data-mode="live" data-ready="false" data-frame="0" data-round="1" data-phase="fighting" data-match="1" data-score-blue="0" data-score-red="0" data-countdown="0" data-cam-x="480.00" data-cam-y="272.00" data-cam-zoom="1.8000" data-cam-shake="0.00" data-shared-energy="0" data-super-blue="0" data-super-red="0" data-active-skill="" data-skill-phase="" data-clash-balance="0.00" data-vfx-particles="0" data-frame-ms="0.00">
  <header data-region="top-hud" aria-label="Thông tin trận đấu LIVE">
    <div class="live-top-bar">
      <div class="live-badge">
        <span class="live-dot" aria-hidden="true"></span>
        <span>TRỰC TIẾP · CPU VS CPU</span>
      </div>
      <div class="live-session-score" aria-label="Điểm phiên Xanh Đỏ">
        <span class="live-faction-blue">XANH</span>
        <span class="live-score-num" data-live-score-blue>0</span>
        <span class="live-score-sep">-</span>
        <span class="live-score-num" data-live-score-red>0</span>
        <span class="live-faction-red">ĐỎ</span>
      </div>
      <div class="live-match-pill" data-live-match>Trận 1</div>
    </div>

    <div class="live-fighters-hud">
      <section class="live-fighter live-fighter-blue" data-live-fighter="0" aria-label="Phe Xanh">
        <div class="live-fighter-head">
          <span class="live-fighter-tag"><i class="live-swatch live-swatch-blue" aria-hidden="true"></i>XANH</span>
          <span class="live-hp-text" data-live-hp-text="0">${rules.maxHealth} / ${rules.maxHealth}</span>
        </div>
        <div class="live-hp-track" role="progressbar" aria-label="Máu phe Xanh" aria-valuemin="0" aria-valuemax="${rules.maxHealth}" aria-valuenow="${rules.maxHealth}">
          <div class="live-hp-fill live-hp-blue" data-live-hp-bar="0" style="width:100%"></div>
        </div>
        <div class="live-pips" data-live-pips="0" aria-label="Hiệp thắng phe Xanh">${roundPipsMarkup()}<span class="live-super-badge live-super-blue" data-live-super="0" hidden><span class="live-super-tag">SIÊU CẤP</span><span class="live-super-name" data-live-super-name="0"></span><span class="live-super-time" data-live-super-time="0">0s</span></span></div>
      </section>

      <div class="live-center-clock">
        <div class="live-round-label" data-live-round-label>Hiệp 01</div>
        <div class="live-timer" data-live-timer>${rules.roundSeconds}</div>
      </div>

      <section class="live-fighter live-fighter-red" data-live-fighter="1" aria-label="Phe Đỏ">
        <div class="live-fighter-head">
          <span class="live-hp-text" data-live-hp-text="1">${rules.maxHealth} / ${rules.maxHealth}</span>
          <span class="live-fighter-tag">ĐỎ<i class="live-swatch live-swatch-red" aria-hidden="true"></i></span>
        </div>
        <div class="live-hp-track" role="progressbar" aria-label="Máu phe Đỏ" aria-valuemin="0" aria-valuemax="${rules.maxHealth}" aria-valuenow="${rules.maxHealth}">
          <div class="live-hp-fill live-hp-red" data-live-hp-bar="1" style="width:100%"></div>
        </div>
        <div class="live-pips live-pips-red" data-live-pips="1" aria-label="Hiệp thắng phe Đỏ"><span class="live-super-badge live-super-red" data-live-super="1" hidden><span class="live-super-tag">SIÊU CẤP</span><span class="live-super-name" data-live-super-name="1"></span><span class="live-super-time" data-live-super-time="1">0s</span></span>${roundPipsMarkup()}</div>
      </section>
    </div>

    <div class="live-energy-row">
      <span class="live-energy-label">NĂNG LƯỢNG CHUNG</span>
      <div class="live-energy-track" data-live-energy-track role="progressbar" aria-label="Thanh năng lượng chung" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <div class="live-energy-fill" data-live-energy-fill style="width:0%"></div>
      </div>
      <span class="live-energy-text" data-live-energy-text>0%</span>
    </div>

    <section class="live-mvp-bar" data-live-mvp aria-label="Khu vực MVP và thống kê CPU">
      <div class="live-mvp-header">
        <span class="live-mvp-title">MVP KHÁN GIẢ</span>
        <span class="live-mvp-waiting" data-live-mvp-status>Chờ MVP khán giả...</span>
        <span class="live-mvp-sub">Thống kê CPU trận</span>
      </div>
      <div class="live-stats-grid">
        <div class="live-stat-team live-stat-blue">
          <span class="live-stat-side">XANH</span>
          <span class="live-stat-item">Sát thương <strong data-live-stat="0-damage">0</strong></span>
          <span class="live-stat-item">Đòn trúng <strong data-live-stat="0-hits">0</strong></span>
          <span class="live-stat-item">Combo tối đa <strong data-live-stat="0-combo">0</strong></span>
        </div>
        <div class="live-stat-team live-stat-red">
          <span class="live-stat-side">ĐỎ</span>
          <span class="live-stat-item">Sát thương <strong data-live-stat="1-damage">0</strong></span>
          <span class="live-stat-item">Đòn trúng <strong data-live-stat="1-hits">0</strong></span>
          <span class="live-stat-item">Combo tối đa <strong data-live-stat="1-combo">0</strong></span>
        </div>
      </div>
    </section>
  </header>

  <main data-region="arena" aria-label="Sàn đấu Stickman">
    <canvas id="live-canvas" width="1080" height="960" aria-label="Sàn đấu Stickman LIVE"></canvas>
    <div class="live-summary-overlay" data-live-summary hidden role="status" aria-live="polite">
      <div class="live-summary-card">
        <div class="live-summary-eyebrow">KẾT THÚC TRẬN ĐẤU · BO3</div>
        <h2 class="live-summary-title" data-live-summary-title>XANH THẮNG TRẬN!</h2>
        <p class="live-summary-rounds" data-live-summary-rounds>Tỉ số hiệp: XANH 0 - 0 ĐỎ</p>
        <p class="live-summary-session" data-live-summary-session>Điểm phiên: XANH 0 - 0 ĐỎ</p>
        <div class="live-summary-countdown" data-live-summary-countdown>Trận tiếp theo sau 5s</div>
      </div>
    </div>
  </main>

  <footer data-region="bottom-safe" aria-label="Vùng an toàn và hướng dẫn tương tác">
    ${bottomContent}
  </footer>
</div>
`;
}

export const liveMarkup = renderLiveMarkup(legendMarkup);

export function buildLiveMarkup(isTest: boolean): string {
  return isTest ? renderLiveMarkup(simulatorMarkup) : liveMarkup;
}
