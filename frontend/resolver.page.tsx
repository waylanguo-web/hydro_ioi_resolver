import { addPage, NamedPage, React, ReactDOM } from '@hydrooj/ui-default';
import type { Notice, ResolverInput, Step } from '../interface';
import { advancePlayback, isFullScore, openPlayback } from '../resolver';

const notices: Record<Notice, string> = {
  'no-freeze': '比赛未设置有效的封榜时间，当前显示比赛成绩。',
  'no-frozen-submissions': '封榜期间没有待揭晓的提交。',
  unjudged: '仍有提交未完成评测。请等待评测结束后刷新页面。',
  'standings-mismatch': '重建成绩与 Hydro 原榜不一致。请核对比赛记录后刷新页面。',
};

const format = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 15, useGrouping: false });
const score = (n: number) => format.format(n);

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
  const [speed, setSpeed] = React.useState(1);
  const [fullscreen, setFullscreen] = React.useState(false);
  const [fullscreenError, setFullscreenError] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const viewport = React.useRef<HTMLDivElement>(null);
  const rows = React.useRef(new Map<number, HTMLDivElement>());
  const lockedUntil = React.useRef(0);
  const { cursor, ranking } = state;
  const end = data.steps.length - 1;
  const step = data.steps[cursor];
  const active = 'team' in step ? step.team : null;
  const problem = 'problem' in step ? step.problem : null;
  const showPenalty = data.initial.some((row) => row.penalty !== undefined);
  const columnCount = data.problems.length;

  const change = React.useCallback((direction: 1 | -1) => {
    setPlaying(false);
    if (performance.now() < lockedUntil.current) return;
    lockedUntil.current = performance.now() + (step.kind === 'move' ? 420 : 140) / speed;
    setState((current) => advancePlayback(data, current, direction));
  }, [data, speed, step.kind]);

  const reset = React.useCallback(() => {
    setPlaying(false);
    lockedUntil.current = 0;
    setState(openPlayback(data));
  }, [data]);

  React.useEffect(() => {
    if (!playing || cursor >= end) return;
    const delay = (step.kind === 'move' ? 850 : step.kind === 'judge' ? 650 : 480) / speed;
    const timer = window.setTimeout(() => {
      setState((current) => advancePlayback(data, current, 1));
      if (cursor + 1 === end) setPlaying(false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [cursor, data, end, playing, speed, step.kind]);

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

  React.useEffect(() => {
    const panel = viewport.current;
    if (!panel) return;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches || speed === 4 ? 'instant' : 'smooth';
    if (step.kind === 'bottom') panel.scrollTo({ top: panel.scrollHeight, behavior });
    else if (step.kind === 'frozen' || step.kind === 'finish') panel.scrollTo({ top: 0, behavior });
    else if (active !== null) {
      const position = ranking.order.indexOf(active);
      const row = rows.current.get(active);
      if (!row || position < 0) return;
      const top = row.offsetHeight * (position + 0.5) - panel.clientHeight / 2;
      const target = problem === null ? null : row.querySelector<HTMLElement>(`[data-problem="${problem}"]`);
      let { scrollLeft: left } = panel;
      if (target) {
        if (target.offsetLeft < left) left = target.offsetLeft;
        if (target.offsetLeft + target.offsetWidth > left + panel.clientWidth) left = target.offsetLeft + target.offsetWidth - panel.clientWidth;
      }
      panel.scrollTo({ top: Math.max(0, top), left, behavior });
    }
  }, [active, problem, ranking.order, speed, step.kind]);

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
    <div ref={root} className="resolver-shell" style={{
      '--problem-count': columnCount, '--team-count': data.teams.length, '--motion': `${420 / speed}ms`,
      '--penalty-column': showPenalty ? 'var(--penalty-width)' : '0px',
    } as React.CSSProperties}>
      <header className="resolver-top">
        <div>
          <p className="resolver-rule">{data.rule === 'strictioi' ? 'StrictIOI' : 'IOI'} 滚榜</p>
          <h1>{data.name}</h1>
        </div>
        <div className="resolver-speech" aria-live="polite">
          {active !== null && step.kind !== 'team' && <span className="resolver-subject">{data.teams[active].name}{problem !== null ? ` / ${data.problems[problem].label}` : ''}</span>}
          <strong>{describe(step, data)}</strong>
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
              return (
                <div key={info.id} ref={(element) => { if (element) rows.current.set(team, element); else rows.current.delete(team); }}
                  role="row" aria-rowindex={index + 2}
                  className={`resolver-row resolver-grid${selected ? ' is-active' : ''}${movement ? ' is-moving' : ''}`}
                  style={{ '--row-index': index } as React.CSSProperties}>
                  <span className="resolver-rank" role="cell" aria-label={info.unranked ? '打星队伍' : undefined}>{ranking.ranks[team] ?? '★'}</span>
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
                        const points = value ?? 0;
                        const ratio = Math.min(1, points / (weight || 100));
                        const frozenRow = data.initial[team];
                        const frozenPoints = frozenRow.attempts[index] > 0 ? score(frozenRow.scores[index] ?? 0) : '—';
                        const shown = pending ? frozenPoints : score(points);
                        const detail = kind === 'first-blood' ? ' · 全场首个满分' : '';
                        const description = pending
                          ? `${label}：封榜前 ${frozenPoints} / ${score(weight)} · ${pending} 次待揭晓`
                          : kind === 'untouched' ? `${label}：未提交` : `${label}：${shown} / ${score(weight)}${detail}`;
                        const partialColor = `rgb(${Math.round(176 - 176 * ratio)} ${Math.round(235 - 137 * ratio)} ${Math.round(178 - 151 * ratio)})`;
                        return (
                          <span key={label} data-problem={index} className={`resolver-cell is-${kind}${pending ? ' has-pending' : ''}${focus ? ' is-target' : ''}${focus && step.kind === 'problem' ? ' is-selecting' : ''}`}
                            style={kind === 'partial' ? { backgroundColor: partialColor, color: ratio > 0.73 ? '#fff' : '#061807' } : undefined}
                            title={description} aria-label={description}>
                            {kind === 'untouched' ? <span className="resolver-problem-label">{label}</span> : (
                              <span className="resolver-points">
                                {shown}{pending > 0 && <sup className="resolver-pending-count">(+{pending})</sup>}
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <span className="resolver-total" role="cell">{score(row.total)}</span>
                  {showPenalty && <span className="resolver-penalty" role="cell" aria-label={`${row.penalty ?? 0} 分钟罚时`}>{row.penalty ?? 0}<small>分钟</small></span>}
                </div>
              );
            })}
            {data.teams.length === 0 && <p className="resolver-empty">暂无参赛队伍</p>}
          </div>
        </div>
      </div>

      <footer className="resolver-controls" aria-label="滚榜控制">
        {end > 0 && <>
          <button type="button" onClick={reset} title="键盘 0" disabled={!cursor}>重开</button>
          <button type="button" onClick={() => change(-1)} title="键盘 ←" disabled={!cursor}>← 上一步</button>
          <button type="button" className="resolver-primary" onClick={() => change(1)} title="键盘 →、N、空格" disabled={cursor === end}>下一步 →</button>
          <button type="button" onClick={() => setPlaying((value) => !value)} disabled={cursor === end}>{playing ? '暂停' : '连播'}</button>
          <label>速度 <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            <option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
          </select></label>
          <span className="resolver-progress"><progress value={cursor} max={end} aria-label="滚榜进度" /><span>{cursor} / {end}</span></span>
        </>}
        <button type="button" onClick={toggleFullscreen} className="resolver-fullscreen">{fullscreen ? '退出全屏' : '全屏'}</button>
        {fullscreenError && <span role="status">浏览器未能切换全屏</span>}
      </footer>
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
