import type { CellChange, Medal, MedalQuotas, ResolverInput, Standing, Step, TeamInfo, TeamRow } from './interface';

interface Submission {
  id: string;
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

export function medalForRank(rank: number | null, medals?: MedalQuotas): Medal | undefined {
  if (!medals || rank === null || rank < 1) return undefined;
  let cutoff = 0;
  for (const medal of ['gold', 'silver', 'bronze'] as const) {
    const count = medals[medal];
    if (Number.isSafeInteger(count) && count > 0) cutoff += count;
    if (rank <= cutoff) return medal;
  }
  return undefined;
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
  return {
    total: row.total, penalty: row.penalty, score: row.scores[problem],
    pending: row.pending[problem], attempts: row.attempts[problem],
  };
}

export function changeCell(row: TeamRow, problem: number, change: CellChange): TeamRow {
  const scores = row.scores.slice();
  const pending = row.pending.slice();
  const attempts = row.attempts.slice();
  scores[problem] = change.score;
  pending[problem] = change.pending;
  attempts[problem] = change.attempts;
  return { total: change.total, ...(change.penalty === undefined ? {} : { penalty: change.penalty }), scores, pending, attempts };
}

export function isFullScore(score: number | null, weight: number): boolean {
  return score !== null && weight > 0 && score >= weight * (1 - 4 * Number.EPSILON);
}

function prepareTeam<Entry extends Submission>(team: TimelineTeam<Entry>, weights: number[]) {
  const judged = weights.map((): Entry[] => []);
  for (const entry of team.submissions) {
    if (!entry.unjudged) judged[entry.problem].push(entry);
  }
  const firstFull = weights.map((weight, problem) => {
    if (!isFullScore(team.official.scores[problem], weight)) return undefined;
    const entries = judged[problem];
    let low = 0;
    let high = entries.length;
    // StrictIOI can reach full marks across several submissions. Search the judged prefixes.
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const score = team.evaluate(entries.slice(0, mid + 1)).scores[problem];
      if (isFullScore(score, weight)) high = mid;
      else low = mid + 1;
    }
    return entries[low];
  });

  const complete = new Set<number>();
  const submissions = team.submissions.filter((entry) => {
    if (complete.has(entry.problem)) return false;
    if (entry === firstFull[entry.problem]) complete.add(entry.problem);
    return true;
  });
  // Preserve Hydro's score check. Only rebuild the penalty when the ignored suffix would affect it.
  const official = team.official.penalty !== undefined && submissions.length !== team.submissions.length
    ? { ...team.official, penalty: team.evaluate(submissions).penalty } : team.official;
  return { ...team, submissions, official, firstFull };
}

function findFirstBlood(teams: { firstFull: (Submission | undefined)[] }[], weights: number[]) {
  return weights.map((_, problem) => {
    let firstSubmission: string | undefined;
    let firstTeam: number | null = null;
    teams.forEach((team, index) => {
      const candidate = team.firstFull[problem]?.id;
      if (candidate !== undefined && (firstSubmission === undefined || candidate < firstSubmission)) {
        firstSubmission = candidate;
        firstTeam = index;
      }
    });
    return firstTeam;
  });
}

export function buildTimeline<Entry extends Submission>(
  input: TimelineTeam<Entry>[], weights: number[], hasFreeze: boolean,
): Pick<ResolverInput, 'initial' | 'steps' | 'notice' | 'firstBlood'> {
  const teams = input.map((team) => prepareTeam(team, weights));
  const info = teams.map((team) => team.info);
  const queue = teams.map(({ submissions }) => weights.map((_, problem) => ({
    entries: submissions.filter((entry) => entry.frozen && entry.problem === problem),
    read: 0,
  })));
  const revealed = teams.map(({ submissions }) => submissions.filter((entry) => !entry.frozen));
  const initial = teams.map((team, index) => {
    const attempts = weights.map(() => 0);
    for (const entry of revealed[index]) attempts[entry.problem]++;
    return { ...team.evaluate(revealed[index]), pending: queue[index].map(({ entries }) => entries.length), attempts };
  });
  const staticBoard = (notice: ResolverInput['notice'], firstBlood = weights.map((): number | null => null)) => (
    { initial, steps: [{ kind: 'frozen' } as const], firstBlood, notice }
  );
  if (teams.some(({ submissions }) => submissions.some((entry) => entry.unjudged))) return staticBoard('unjudged');
  const official = teams.map(({ official: standing }) => ({ ...standing, pending: [] }));
  const officialRanks = rankBoard(official, info).ranks;
  const rows = initial.slice();
  let ranking = rankBoard(rows, info);
  const steps: Step[] = [{ kind: 'frozen' }, { kind: 'bottom' }];
  let lastTeam = -1;

  // Revisit the current row after any move. Penalty can also send a team down.
  let row = ranking.order.length - 1;
  while (row >= 0) {
    const team = ranking.order[row];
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
        attempts: before.attempts + 1,
      };
      rows[team] = changeCell(previous, problem, after);
      const rankingInputChanged = previous.total !== after.total || previous.penalty !== after.penalty;
      const nextRanking = rankingInputChanged ? rankBoard(rows, info) : ranking;
      const nextRow = rankingInputChanged ? nextRanking.order.indexOf(team) : row;
      const changesResult = (before.score ?? 0) !== (after.score ?? 0) || before.total !== after.total
        || nextRow !== row || (rankingInputChanged && nextRanking.ranks.some((rank, index) => rank !== ranking.ranks[index]));
      ranking = nextRanking;
      steps.push({ kind: 'judge', team, problem, verdict: entry.verdict, before, after, reorder: rankingInputChanged && nextRow === row, changesResult });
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
  const firstBlood = findFirstBlood(teams, weights);
  if (!hasFreeze) return staticBoard('no-freeze', firstBlood);
  if (steps.length === 2) return staticBoard('no-frozen-submissions', firstBlood);
  steps.push({ kind: 'finish' });
  return { initial, steps, firstBlood };
}

export interface Playback {
  cursor: number;
  rows: TeamRow[];
  ranking: ReturnType<typeof rankBoard>;
}

export function playbackStops(steps: Step[]): number[] {
  let selected: Extract<Step, { kind: 'problem' }> | undefined;
  return steps.flatMap((step, index) => {
    if (step.kind === 'frozen' || step.kind === 'bottom' || step.kind === 'finish') return [index];
    if (step.kind === 'problem') {
      const newCell = selected?.team !== step.team || selected.problem !== step.problem;
      selected = step;
      return newCell ? [index] : [];
    }
    if (step.kind === 'judge' && step.changesResult) return [steps[index + 1]?.kind === 'move' ? index + 1 : index];
    return [];
  });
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
