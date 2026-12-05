import { addPage, NamedPage, React, ReactDOM } from '@hydrooj/ui-default';
import type { Medal, Notice, ResolverInput, Step } from '../interface';
import { advancePlayback, isFullScore, medalForRank, openPlayback, playbackStops } from '../resolver';
import { animateStage } from './motion';

const notices: Record<Notice, string> = {
  'no-freeze': '比赛未设置有效的封榜时间，当前显示比赛成绩。',
  'no-frozen-submissions': '封榜期间没有待揭晓的提交。',
  unjudged: '仍有提交未完成评测。请等待评测结束后刷新页面。',
  'standings-mismatch': '重建成绩与 Hydro 原榜不一致。请核对比赛记录后刷新页面。',
};

const format = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 15, useGrouping: false });
const score = (n: number) => format.format(n);
type Judgement = Extract<Step, { kind: 'judge' }>;
const medalLabels: Record<Medal, string> = { gold: '金牌', silver: '银牌', bronze: '铜牌' };

function RankMedal({ tier }: { tier: Medal }) {
  return (
    <svg className={`resolver-medal is-${tier}`} viewBox="0 0 72 76" aria-hidden="true" focusable="false">
      <path className="resolver-medal-ribbon" d="M17 46 11 73l13-6 8 6 5-22m18-5 6 27-13-6-8 6-5-22" />
      <path className="resolver-medal-edge" d="m36 7 7 4 8-1 5 6 8 3 2 8 5 6-2 8 2 8-6 5-3 8-8 1-6 6-8-2-4 2-4-2-8 2-6-6-8-1-3-8-6-5 2-8-2-8 5-6 2-8 8-3 5-6 8 1Z" />
      <circle className="resolver-medal-ring" cx="36" cy="37" r="26" />
      <circle className="resolver-medal-face" cx="36" cy="37" r="22.5" />
      <path className="resolver-medal-engraving" d="M16 29c-3 11 2 22 9 27m31-27c3 11-2 22-9 27M23 17a23 23 0 0 1 26 0" />
    </svg>
  );
}

function resultColor(value: number | null, weight: number, pending: number, attempts: number, firstBlood: boolean) {
  if (pending > 0) return 'pending';
  if (attempts === 0) return 'untouched';
  if (isFullScore(value, weight)) return firstBlood ? 'first-blood' : 'full';
  return (value ?? 0) > 0 ? 'partial' : 'zero';
}

function describe(step: Step, data: ResolverInput) {
  if (step.kind === 'frozen') return data.notice ? notices[data.notice] : '封榜时的排行榜';
  if (step.kind === 'bottom') return '从榜尾开始揭晓';
  if (step.kind === 'finish') return '揭榜完成，最终排行榜';
  if (step.kind === 'team') return `正在揭晓 ${data.teams[step.team].name}`;
  if (step.kind === 'move') return `由第 ${step.from + 1} 行移动到第 ${step.to + 1} 行`;
  if (step.kind === 'judge') {
    const delta = step.after.total - step.before.total;
    return `${step.verdict} · ${delta > 0 ? `+${score(delta)} 分` : '分数不变'}`;
  }
  return `等待揭晓 ${'problem' in step ? data.problems[step.problem].label : ''} 题`;
}

function Resolver({ data }: { data: ResolverInput }) {
  const [state, setState] = React.useState(() => openPlayback(data));
  const [playing, setPlaying] = React.useState(false);
  const [controlsCollapsed, setControlsCollapsed] = React.useState(false);
  const [destination, setDestination] = React.useState<number | null>(null);
  const [judging, setJudging] = React.useState<{ step: Judgement; duration: number } | null>(null);
  const [revealedCursor, setRevealedCursor] = React.useState<number | null>(null);
  const [speed, setSpeed] = React.useState(1);
  const [busy, setBusy] = React.useState(false);
  const [motionRow, setMotionRow] = React.useState<number | null>(null);
  const [fullscreen, setFullscreen] = React.useState(false);
  const [fullscreenError, setFullscreenError] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const viewport = React.useRef<HTMLDivElement>(null);
  const rows = React.useRef(new Map<number, HTMLDivElement>());
  const speedRef = React.useRef(1);
  const inMotion = React.useRef(false);
  const previous = React.useRef(state);
  const { cursor, ranking } = state;
  const end = data.steps.length - 1;
  const step = data.steps[cursor];
  const stops = React.useMemo(() => playbackStops(data.steps), [data]);
  const atNewCell = step.kind === 'problem' && stops.includes(cursor);
  const running = destination !== null || judging !== null;
  const active = 'team' in step ? step.team : null;
  const problem = 'problem' in step ? step.problem : null;
  const showPenalty = data.initial.some((row) => row.penalty !== undefined);
  const columnCount = data.problems.length;

  const seek = React.useCallback((to: number) => {
    inMotion.current = true;
    setBusy(true);
    setState((current) => {
      const direction = to > current.cursor ? 1 : -1;
      while (current.cursor !== to) current = advancePlayback(data, current, direction);
      return current;
    });
  }, [data]);

  const beginBatch = React.useCallback(() => {
    const next = stops.find((value) => value > cursor);
    if (next !== undefined) setDestination(next);
  }, [cursor, stops]);

  const change = React.useCallback((direction: 1 | -1) => {
    if (playing || running || inMotion.current) return;
    if (direction === 1) beginBatch();
    else {
      const prior = stops[stops.findIndex((value) => value >= cursor) - 1];
      if (prior !== undefined) {
        setRevealedCursor(null);
        seek(prior);
      }
    }
  }, [beginBatch, cursor, playing, running, seek, stops]);

  const reset = React.useCallback(() => {
    setPlaying(false);
    setDestination(null);
    setJudging(null);
    setRevealedCursor(null);
    setState(openPlayback(data));
  }, [data]);

  React.useEffect(() => {
    if (!playing || running || busy || cursor >= end) return;
    const timer = window.setTimeout(beginBatch, 380 / speed);
    return () => window.clearTimeout(timer);
  }, [beginBatch, busy, cursor, end, playing, running, speed]);

  React.useEffect(() => {
    if (busy || judging || destination === null) return;
    const next = data.steps[cursor + 1];
    const delay = step.kind === 'judge' ? (step.changesResult ? 320 : 235)
      : step.kind === 'team' || step.kind === 'problem' ? 220 : 85;
    const timer = window.setTimeout(() => {
      if (cursor >= destination) {
        setDestination(null);
      }
      else if (next.kind === 'judge') setJudging({ step: next, duration: 680 / speed });
      else seek(cursor + 1);
    }, delay / speed);
    return () => window.clearTimeout(timer);
  }, [busy, cursor, data, destination, judging, seek, speed, step]);

  React.useEffect(() => {
    if (!judging) return;
    const timer = window.setTimeout(() => {
      setJudging(null);
      setRevealedCursor(cursor + 1);
      seek(cursor + 1);
    }, judging.duration);
    return () => window.clearTimeout(timer);
  }, [cursor, judging, seek]);

  function togglePlay() {
    if (playing || running) {
      setPlaying(false);
      setDestination(null);
    } else setPlaying(true);
  }

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || (event.target instanceof HTMLElement && (event.target.isContentEditable
          || event.target.closest('input, select, textarea') || (event.code === 'Space' && event.target.closest('button'))))) return;
      const key = event.key.toLowerCase();
      if (key === 'arrowright' || key === 'n' || event.code === 'Space') change(1);
      else if (key === 'arrowleft') change(-1);
      else if (key === '0') reset();
      else return;
      event.preventDefault();
    };
    const onFullscreen = () => setFullscreen(document.fullscreenElement === root.current);
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [change, reset]);

  React.useLayoutEffect(() => {
    const panel = viewport.current;
    if (!panel) return;
    const old = previous.current;
    const lastStep = data.steps[old.cursor];
    const traversed = cursor > old.cursor ? step : lastStep;
    const movingTeam = traversed.kind === 'move' && traversed.team === active ? traversed.team : null;
    const edge = step.kind === 'bottom' ? 'bottom' : step.kind === 'frozen' || step.kind === 'finish' ? 'top' : null;
    previous.current = state;
    return animateStage(panel, rows.current, old.ranking.order, ranking.order, {
      team: active, problem, movingTeam, edge, instant: cursor === 0,
    }, speedRef.current, setMotionRow, () => {
      inMotion.current = false;
      setBusy(false);
      if (cursor === end) setPlaying(false);
    });
  }, [active, cursor, data, end, problem, ranking.order, state, step]);

  async function toggleFullscreen() {
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  }

  return (
    <div ref={root} className="resolver-shell" onClick={(event) => {
      if (event.button !== 0 || !event.detail || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || window.getSelection()?.isCollapsed === false || !(event.target instanceof Element)
        || event.target.closest('a, button, input, select, textarea, .resolver-controls, .resolver-controls-edge')) return;
      change(1);
    }} style={{
      '--problem-count': columnCount, '--team-count': data.teams.length,
      '--penalty-column': showPenalty ? 'var(--penalty-width)' : '0px',
      '--judge-duration': judging ? `${judging.duration}ms` : undefined,
      '--score-reveal-duration': `${240 / speed}ms`,
    } as React.CSSProperties}>
      <header className="resolver-top">
        <div>
          <p className="resolver-rule">{data.rule === 'strictioi' ? 'StrictIOI' : 'IOI'} 滚榜</p>
          <h1>{data.name}</h1>
        </div>
        <div className="resolver-speech" aria-live="polite">
          {active !== null && step.kind !== 'team' && <span className="resolver-subject">{data.teams[active].name}{problem !== null ? ` / ${data.problems[problem].label}` : ''}</span>}
          <strong>{judging ? `正在评测 ${data.problems[judging.step.problem].label} 题` : describe(step, data)}</strong>
          {motionRow !== null && <span className="resolver-motion-position" aria-hidden="true">当前第 {motionRow} 行</span>}
        </div>
      </header>

      <div className="resolver-viewport" ref={viewport}>
        <div className="resolver-board" role="table" aria-label="比赛排行榜" aria-rowcount={data.teams.length + 1}>
          <div className="resolver-columns resolver-grid" role="row" aria-rowindex={1}>
            <span role="columnheader">名次</span><span aria-hidden="true" />
            <span role="columnheader">队伍 / 题目</span><span role="columnheader">总分</span>
            {showPenalty && <span role="columnheader">罚时</span>}
          </div>
          <div className="resolver-rows" role="rowgroup">
            {ranking.order.map((team, index) => {
              const info = data.teams[team];
              const row = state.rows[team];
              const selected = active === team;
              const movement = selected && step.kind === 'move';
              const showingPosition = selected && motionRow !== null && !info.unranked;
              const rank = ranking.ranks[team];
              const medal = showingPosition ? undefined : medalForRank(rank, data.medals);
              const rankLabel = info.unranked ? '打星队伍' : showingPosition ? `移动中，第 ${motionRow} 行`
                : medal ? `第 ${rank} 名，${medalLabels[medal]}区` : undefined;
              return (
                <div key={info.id} ref={(element) => { if (element) rows.current.set(team, element); else rows.current.delete(team); }}
                  role="row" aria-rowindex={index + 2}
                  className={`resolver-row resolver-grid${selected ? ' is-active' : ''}${movement ? ' is-moving' : ''}`}
                  style={{ '--row-index': index } as React.CSSProperties}>
                  <span className={`resolver-rank${medal ? ' has-medal' : ''}`} role="cell" aria-label={rankLabel} title={medal ? medalLabels[medal] : undefined}>
                    {medal && <RankMedal tier={medal} />}
                    <span className="resolver-rank-number">{showingPosition ? motionRow : rank ?? '★'}</span>
                  </span>
                  <div className="resolver-avatar" aria-hidden="true">
                    {info.avatar && <img src={info.avatar} alt="" loading="lazy" />}
                  </div>
                  <div className="resolver-team" role="cell">
                    <div className="resolver-identity">
                      <strong>{info.name}</strong>{info.institution && <small>{info.institution}</small>}
                    </div>
                    <div className="resolver-problems" aria-label="各题成绩">
                      {row.scores.map((value, index) => {
                        const { label, weight } = data.problems[index];
                        const pending = row.pending[index];
                        const attempts = row.attempts[index];
                        const focus = selected && problem === index;
                        const kind = resultColor(value, weight, pending, attempts, data.firstBlood[index] === team);
                        const evaluating = judging?.step.team === team && judging.step.problem === index;
                        const justJudged = revealedCursor === cursor && step.kind === 'judge' && step.team === team && step.problem === index;
                        const reveal = justJudged && (step.before.score ?? 0) !== (step.after.score ?? 0);
                        const points = value ?? 0;
                        const ratio = Math.min(1, points / (weight || 100));
                        const shown = attempts > 0 ? score(points) : '—';
                        const detail = kind === 'first-blood' ? ' · 全场首个满分' : '';
                        const description = pending
                          ? `${label}：当前 ${shown} / ${score(weight)} · ${pending} 次待揭晓`
                          : kind === 'untouched' ? `${label}：未提交` : `${label}：${shown} / ${score(weight)}${detail}`;
                        const partialColor = `rgb(${Math.round(176 - 176 * ratio)} ${Math.round(235 - 137 * ratio)} ${Math.round(178 - 151 * ratio)})`;
                        return (
                          <span key={label} data-problem={index} className={`resolver-cell is-${kind}${pending ? ' has-pending' : ''}${focus ? ' is-target' : ''}${focus && step.kind === 'problem' && !atNewCell ? ' is-selecting' : ''}`}
                            style={kind === 'partial' ? { backgroundColor: partialColor } : undefined}
                            title={description} aria-label={description}>
                            {(evaluating || justJudged) && <span key={`judge-${evaluating ? cursor + 1 : cursor}`} className={`resolver-judge-fill ${evaluating ? 'is-sweeping' : 'is-fading'}`} aria-hidden="true" />}
                            {kind === 'untouched' ? <span className="resolver-problem-label">{label}</span> : (
                              <span className="resolver-points">
                                <span key={shown} className={reveal && !evaluating ? 'resolver-score-reveal' : undefined}>{shown}</span>
                              </span>
                            )}
                            {pending > 0 && <sup className="resolver-pending-count">(+{pending})</sup>}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <span className="resolver-total" role="cell">
                    <span key={row.total} className={revealedCursor === cursor && step.kind === 'judge' && step.team === team && step.before.total !== step.after.total ? 'resolver-score-reveal' : undefined}>{score(row.total)}</span>
                  </span>
                  {showPenalty && <span className="resolver-penalty" role="cell" aria-label={`${row.penalty ?? 0} 分钟罚时`}>{row.penalty ?? 0}<small>分钟</small></span>}
                </div>
              );
            })}
            {data.teams.length === 0 && <p className="resolver-empty">暂无参赛队伍</p>}
          </div>
        </div>
      </div>

      <footer id="resolver-controls" className="resolver-controls" aria-label="滚榜控制" hidden={controlsCollapsed}>
        {end > 0 && <>
          <button type="button" onClick={reset} title="键盘 0" disabled={!cursor}>重开</button>
          <button type="button" onClick={() => change(-1)} title="键盘 ←" disabled={!cursor || busy || running || playing}>← 上一步</button>
          <button type="button" className="resolver-primary" onClick={() => change(1)} title="键盘 →、N、空格，或左击榜面" disabled={cursor === end || busy || running || playing}>下一步 →</button>
          <button type="button" onClick={togglePlay} disabled={cursor === end}>{playing || running ? '暂停' : '连播'}</button>
          <label>速度 <select value={speed} onChange={(event) => { speedRef.current = Number(event.target.value); setSpeed(speedRef.current); }}>
            <option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
          </select></label>
          <span className="resolver-progress"><progress value={cursor} max={end} aria-label="滚榜进度" /><span>{cursor} / {end}</span></span>
        </>}
        <button type="button" onClick={toggleFullscreen} className="resolver-fullscreen">{fullscreen ? '退出全屏' : '全屏'}</button>
        <button type="button" className="resolver-controls-toggle is-collapse" aria-label="收起控制栏" aria-controls="resolver-controls" aria-expanded="true" title="收起控制栏" onClick={() => setControlsCollapsed(true)} />
        {fullscreenError && <span role="status">浏览器未能切换全屏</span>}
      </footer>
      {controlsCollapsed && <div className="resolver-controls-edge">
        <button type="button" className="resolver-controls-toggle is-expand" aria-label="展开控制栏" aria-controls="resolver-controls" aria-expanded="false" title="展开控制栏" onClick={() => setControlsCollapsed(false)} />
      </div>}
    </div>
  );
}

addPage(new NamedPage(['resolver'], () => {
  const mount = document.getElementById('ioi-resolver');
  const data = UiContext.payload as ResolverInput;
  if (mount && data) {
    document.title = `${data.name} · IOI Resolver`;
    ReactDOM.createRoot(mount).render(<Resolver data={data} />);
  }
}));
