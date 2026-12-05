import type { CellChange, ResolverInput, Standing, Step, TeamInfo, TeamRow } from './interface';

interface Submission {
  frozen: boolean;
  problem: number;
  unjudged: boolean;
  verdict: string;
}

interface TimelineTeam<Entry extends Submission> {
  info: TeamInfo;
  submissions: Entry[];
  official: Standing;
  evaluate: (entries: Entry[]) => Standing;
}

export function rankBoard(rows: TeamRow[], teams: TeamInfo[]) {
  const compare = (a: number, b: number) => rows[b].total - rows[a].total
    || (rows[a].penalty ?? 0) - (rows[b].penalty ?? 0);
  const order = teams.map((_, index) => index).sort((a, b) => compare(a, b) || teams[a].id - teams[b].id);
  const ranks: (number | null)[] = Array(teams.length).fill(null);
  let count = 0;
  let previous: number | undefined;
  let rank = 0;
  for (const team of order) {
    if (teams[team].unranked) continue;
    count++;
    if (previous === undefined || compare(previous, team) !== 0) rank = count;
    ranks[team] = rank;
    previous = team;
  }
  return { order, ranks };
}

function cell(row: TeamRow, problem: number): CellChange {
  return { total: row.total, penalty: row.penalty, score: row.scores[problem], pending: row.pending[problem] };
}

export function changeCell(row: TeamRow, problem: number, change: CellChange): TeamRow {
  const scores = row.scores.slice();
  const pending = row.pending.slice();
  scores[problem] = change.score;
  pending[problem] = change.pending;
  return { total: change.total, ...(change.penalty === undefined ? {} : { penalty: change.penalty }), scores, pending };
}

export function buildTimeline<Entry extends Submission>(
  teams: TimelineTeam<Entry>[], problemCount: number, hasFreeze: boolean,
): Pick<ResolverInput, 'initial' | 'steps' | 'notice'> {
  const info = teams.map((team) => team.info);
  const queue = teams.map(({ submissions }) => Array.from({ length: problemCount }, (_, problem) => ({
    entries: submissions.filter((entry) => entry.frozen && entry.problem === problem),
    read: 0,
  })));
  const revealed = teams.map(({ submissions }) => submissions.filter((entry) => !entry.frozen));
  const initial = teams.map((team, index) => ({
    ...team.evaluate(revealed[index]), pending: queue[index].map(({ entries }) => entries.length),
  }));
  const staticBoard = (notice: ResolverInput['notice']) => ({ initial, steps: [{ kind: 'frozen' } as const], notice });
  if (teams.some(({ submissions }) => submissions.some((entry) => entry.unjudged))) return staticBoard('unjudged');
  const official = teams.map(({ official: standing }) => ({ ...standing, pending: [] }));
  const officialRanks = rankBoard(official, info).ranks;
  const rows = initial.slice();
  let { order } = rankBoard(rows, info);
  const steps: Step[] = [{ kind: 'frozen' }, { kind: 'bottom' }];
  let lastTeam = -1;

  // Revisit the current row after any move. Penalty can also send a team down.
  let row = order.length - 1;
  while (row >= 0) {
    const team = order[row];
    const problem = queue[team].findIndex(({ entries, read }) => read < entries.length);
    if (problem === -1) {
      row--;
      continue;
    }
    if (team !== lastTeam) steps.push({ kind: 'team', team });
    lastTeam = team;
    steps.push({ kind: 'problem', team, problem });
    const target = queue[team][problem];

    while (target.read < target.entries.length) {
      const entry = target.entries[target.read++];
      const previous = rows[team];
      const before = cell(previous, problem);
      revealed[team].push(entry);
      const scores = teams[team].evaluate(revealed[team]);
      const after = {
        total: scores.total, penalty: scores.penalty, score: scores.scores[problem], pending: before.pending - 1,
      };
      rows[team] = changeCell(previous, problem, after);
      const rankChanged = previous.total !== after.total || previous.penalty !== after.penalty;
      if (rankChanged) order = rankBoard(rows, info).order;
      const nextRow = rankChanged ? order.indexOf(team) : row;
      steps.push({ kind: 'judge', team, problem, verdict: entry.verdict, before, after, reorder: rankChanged && nextRow === row });
      if (nextRow !== row) {
        steps.push({ kind: 'move', team, problem, from: row, to: nextRow });
        row = Math.max(row, nextRow);
        lastTeam = -1;
        break;
      }
      if ((after.score ?? 0) > (before.score ?? 0)) break;
    }
  }

  const { ranks } = rankBoard(rows, info);
  if (rows.some((entry, index) => entry.total !== official[index].total || entry.penalty !== official[index].penalty
    || entry.scores.some((score, problem) => score !== official[index].scores[problem]) || ranks[index] !== officialRanks[index])) {
    return staticBoard('standings-mismatch');
  }
  if (!hasFreeze) return staticBoard('no-freeze');
  if (steps.length === 2) return staticBoard('no-frozen-submissions');
  steps.push({ kind: 'finish' });
  return { initial, steps };
}

export interface Playback {
  cursor: number;
  rows: TeamRow[];
  ranking: ReturnType<typeof rankBoard>;
}

export function openPlayback(data: ResolverInput): Playback {
  return { cursor: 0, rows: data.initial, ranking: rankBoard(data.initial, data.teams) };
}

export function advancePlayback(data: ResolverInput, state: Playback, direction: 1 | -1): Playback {
  const cursor = state.cursor + direction;
  if (cursor < 0 || cursor >= data.steps.length) return state;
  const step = data.steps[direction === 1 ? cursor : state.cursor];
  let { rows, ranking } = state;
  if (step.kind === 'judge') {
    rows = rows.slice();
    const change = direction === 1 ? step.after : step.before;
    rows[step.team] = changeCell(rows[step.team], step.problem, change);
    if (step.reorder) ranking = rankBoard(rows, data.teams);
  }
  if (step.kind === 'move') {
    if (direction === 1) ranking = rankBoard(rows, data.teams);
    else {
      const judge = data.steps[cursor];
      if (judge.kind !== 'judge') throw new Error('A move must follow its judgement');
      const previous = rows.slice();
      previous[judge.team] = changeCell(previous[judge.team], judge.problem, judge.before);
      ranking = rankBoard(previous, data.teams);
    }
  }
  return { cursor, rows, ranking };
}
