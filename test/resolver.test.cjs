const assert = require('node:assert/strict');
const { test } = require('node:test');
const { advancePlayback, buildTimeline, medalForRank, openPlayback, playbackStops, rankBoard } = require('../resolver.ts');

let submissionNumber = 0;
function submit(problem, score, frozen = false, subtasks = undefined, id = String(++submissionNumber).padStart(8, '0')) {
  return { id, problem, score, frozen, subtasks, unjudged: false, verdict: score === 100 ? 'AC' : 'WA' };
}

function points(weights, strict = false) {
  return (entries) => {
    const scores = weights.map((weight, problem) => {
      const attempts = entries.filter((entry) => entry.problem === problem);
      if (!attempts.length) return null;
      if (!strict) return Math.max(...attempts.map(({ score }) => score)) * weight / 100;
      const subtasks = {};
      for (const entry of attempts) {
        for (const [key, value] of Object.entries(entry.subtasks)) subtasks[key] = Math.max(subtasks[key] ?? 0, value);
      }
      return Object.values(subtasks).reduce((sum, value) => sum + value, 0) * weight / 100;
    });
    return { scores, total: scores.reduce((sum, value) => sum + (value ?? 0), 0) };
  };
}

function team(id, submissions, evaluate = points([100]), unranked = false, official = evaluate(submissions)) {
  return { info: { id, name: `Team ${id}`, unranked }, submissions, evaluate, official };
}

function replay(teams, weights, hasFreeze = true) {
  const data = { teams: teams.map(({ info }) => info), ...buildTimeline(teams, weights, hasFreeze) };
  const snapshots = [openPlayback(data)];
  while (snapshots.length < data.steps.length) snapshots.push(advancePlayback(data, snapshots.at(-1), 1));
  return { data, snapshots };
}

test('bottom-up replay revisits the displaced row, consumes every submission and reverses exactly', () => {
  const evaluate = points([60, 55.5]);
  const teams = [
    team(1, [submit(0, 100), submit(1, 40)], evaluate),
    team(2, [submit(0, 80), submit(1, 30, true)], evaluate),
    team(3, [submit(0, 20), submit(0, 10, true), submit(0, 100, true), submit(1, 99, true)], evaluate),
  ];
  const { data, snapshots } = replay(teams, [60, 55.5]);
  assert.equal(data.notice, undefined);
  assert.deepEqual(data.steps.slice(0, 4).map(({ kind }) => kind), ['frozen', 'bottom', 'team', 'problem']);
  assert.deepEqual(data.steps.filter(({ kind }) => kind === 'judge').map(({ team, problem }) => [team, problem]), [[2, 0], [2, 0], [1, 1], [2, 1]]);
  assert.deepEqual(data.steps.filter(({ kind }) => kind === 'move').map(({ from, to }) => [from, to]), [[2, 1], [2, 1], [2, 0]]);
  assert.equal(snapshots.at(-1).rows[2].total, 114.945);
  assert.deepEqual(snapshots.at(-1).rows.map(({ pending }) => pending), [[0, 0], [0, 0], [0, 0]]);
  let current = snapshots.at(-1);
  assert.deepEqual(advancePlayback(data, current, 1), current);
  for (let index = snapshots.length - 2; index >= 0; index--) {
    current = advancePlayback(data, current, -1);
    assert.deepEqual(current, snapshots[index]);
  }
  assert.deepEqual(advancePlayback(data, current, -1), current);
});

test('StrictIOI keeps the best per subtask, weights fractional scores, and ties without ranking stars', () => {
  const strict = points([55.5], true);
  const teams = [
    team(1, [submit(0, 40, false, { a: 40, b: 0 }), submit(0, 60, true, { a: 0, b: 60 })], strict),
    team(2, [submit(0, 100, false, { a: 40, b: 60 })], strict, true),
    team(3, [submit(0, 100, false, { a: 40, b: 60 })], strict),
    team(4, [submit(0, 80, false, { a: 40, b: 40 })], strict),
  ];
  const { data, snapshots } = replay(teams, [55.5]);
  assert.equal(data.initial[0].total, 22.2);
  assert.equal(snapshots.at(-1).rows[0].total, 55.5);
  assert.deepEqual(snapshots.at(-1).ranking.ranks, [1, null, 1, 3]);
});

test('a team moving down on penalty can still reveal its remaining submissions', () => {
  const evaluate = (entries) => ({ ...points([100])(entries), penalty: entries.length * 10 });
  const teams = [
    team(1, [submit(0, 50), submit(0, 40, true), submit(0, 80, true)], evaluate),
    team(2, [submit(0, 50)], (entries) => ({ ...evaluate(entries), penalty: 15 })),
  ];
  const { data, snapshots } = replay(teams, [100]);
  assert.deepEqual(data.steps.filter(({ kind }) => kind === 'move').map(({ from, to }) => [from, to]), [[0, 1], [1, 0]]);
  assert.deepEqual(snapshots.at(-1).ranking.ranks, [1, 2]);
  assert.deepEqual(rankBoard(snapshots.at(-1).rows, data.teams).order, [0, 1]);
});

test('static and blocked boards have no playable outcome', () => {
  assert.equal(replay([], [100], false).data.notice, 'no-freeze');
  assert.equal(replay([team(1, [submit(0, 50)])], [100]).data.notice, 'no-frozen-submissions');
  const waiting = replay([team(1, [{ ...submit(0, 90, true), unjudged: true }])], [100]).data;
  assert.equal(waiting.notice, 'unjudged');
  assert.deepEqual(waiting.steps, [{ kind: 'frozen' }]);
  const mismatch = replay([team(1, [submit(0, 90, true)], undefined, false, { total: 50, scores: [50] })], [100]).data;
  assert.equal(mismatch.notice, 'standings-mismatch');
  assert.deepEqual(mismatch.steps, [{ kind: 'frozen' }]);
});

test('first blood uses the time StrictIOI subtasks reach full marks, independent of playback and rank', () => {
  const evaluate = points([55.5, 100], true);
  const { data, snapshots } = replay([
    team(1, [submit(0, 100, true, { a: 70, b: 30 }, '0050'), submit(1, 20, false, { a: 20 }, '0010')], evaluate),
    team(2, [
      submit(0, 70, false, { a: 70 }, '0020'),
      submit(0, 30, true, { a: 0, b: 30 }, '0040'),
      submit(1, 0, true, { a: 0 }, '0060'),
    ], evaluate),
  ], [55.5, 100]);
  assert.deepEqual(data.firstBlood, [1, null]);
  assert.deepEqual(data.initial[1].attempts, [1, 0]);
  assert.deepEqual(snapshots.at(-1).rows[1].attempts, [2, 1]);
  assert.deepEqual(snapshots.at(-1).rows[1].scores, [55.5, 0]);
});

test('a click runs through unchanged submissions, then stops after a score change and its movement', () => {
  const { data } = replay([
    team(1, [submit(0, 50)]),
    team(2, [submit(0, 0, true), submit(0, 70, true), submit(0, 60, true)]),
  ], [100]);
  const verdicts = data.steps.filter((step) => step.kind === 'judge');
  assert.deepEqual(verdicts.map(({ changesResult }) => changesResult), [false, true, false]);
  assert.deepEqual(playbackStops(data.steps).map((cursor) => data.steps[cursor].kind), ['frozen', 'bottom', 'problem', 'move', 'finish']);
});

test('a ranking tie stops a click even when scores and physical row order stay the same', () => {
  const calculate = points([100]);
  const evaluate = (entries) => ({ ...calculate(entries), penalty: entries.length * 10 });
  const { data } = replay([
    team(1, [submit(0, 50), submit(0, 40, true)], evaluate),
    team(2, [submit(0, 50), submit(0, 30)], evaluate),
  ], [100]);
  assert.equal(data.steps.some((step) => step.kind === 'move'), false);
  const judge = data.steps.find((step) => step.kind === 'judge');
  assert.equal(judge.before.total, judge.after.total);
  assert.equal(judge.changesResult, true);
  assert.deepEqual(playbackStops(data.steps).map((cursor) => data.steps[cursor].kind), ['frozen', 'bottom', 'problem', 'judge', 'finish']);
});

test('each new cell gets a cue before judging, even after an unchanged result', () => {
  const evaluate = points([100, 100]);
  const { data } = replay([
    team(1, [submit(0, 30), submit(0, 0, true)], evaluate),
    team(2, [submit(0, 0, true), submit(1, 0, true)], evaluate),
  ], [100, 100]);
  const stopped = playbackStops(data.steps).map((cursor) => data.steps[cursor]);
  assert.deepEqual(stopped.map((step) => step.kind), ['frozen', 'bottom', 'problem', 'problem', 'problem', 'finish']);
  assert.deepEqual(stopped.filter((step) => step.kind === 'problem').map(({ team, problem }) => [team, problem]), [[1, 0], [1, 1], [0, 0]]);
});

test('full marks before the freeze remove later attempts, including unfinished ones, only for that problem', () => {
  const evaluate = points([100, 50]);
  const { data, snapshots } = replay([
    team(1, [
      submit(0, 100), submit(0, 30), { ...submit(0, 0, true), unjudged: true },
      submit(1, 0), submit(1, 50, true),
    ], evaluate),
  ], [100, 50]);
  assert.equal(data.notice, undefined);
  assert.deepEqual(data.initial[0].pending, [0, 1]);
  assert.deepEqual(data.initial[0].attempts, [1, 1]);
  assert.deepEqual(data.steps.filter((step) => step.kind === 'judge').map((step) => step.problem), [1]);
  assert.equal(snapshots.at(-1).rows[0].total, 125);
});

test('StrictIOI stops when cumulative subtasks reach full marks during the reveal', () => {
  const evaluate = points([70], true);
  const { data, snapshots } = replay([
    team(1, [
      submit(0, 30, false, { a: 30 }), submit(0, 70, true, { a: 0, b: 70 }),
      { ...submit(0, 0, true, {}), unjudged: true }, submit(0, 100, true, { a: 30, b: 70 }),
    ], evaluate),
  ], [70]);
  assert.equal(data.notice, undefined);
  assert.deepEqual(data.initial[0].pending, [1]);
  assert.equal(data.steps.filter((step) => step.kind === 'judge').length, 1);
  assert.deepEqual(snapshots.at(-1).rows[0].scores, [70]);
  assert.deepEqual(data.firstBlood, [0]);
});

test('post-full attempts leave the reveal penalty and any resulting movement out of the board', () => {
  const calculate = points([100]);
  const evaluate = (entries) => ({ ...calculate(entries), penalty: entries.length * 10 });
  const { data, snapshots } = replay([
    team(1, [submit(0, 100), submit(0, 60, true), submit(0, 0, true)], evaluate),
    team(2, [submit(0, 30), submit(0, 100, true)], evaluate),
  ], [100]);
  assert.deepEqual(data.initial[0].pending, [0]);
  assert.equal(data.steps.filter((step) => step.kind === 'judge').length, 1);
  assert.deepEqual(snapshots.at(-1).rows.map(({ penalty }) => penalty), [10, 20]);
  assert.deepEqual(snapshots.at(-1).ranking.order, [0, 1]);
});

test('medals follow cumulative quotas, shared ranks and unranked teams', () => {
  const quotas = { gold: 1, silver: 2, bronze: 2 };
  assert.deepEqual([1, null, 1, 3, 4, 5, 6].map((rank) => medalForRank(rank, quotas)),
    ['gold', undefined, 'gold', 'silver', 'bronze', 'bronze', undefined]);
  assert.equal(medalForRank(1, { gold: 0, silver: 0, bronze: 1 }), 'bronze');
  assert.equal(medalForRank(1, { gold: 0, silver: 0, bronze: 0 }), undefined);
  assert.equal(medalForRank(1), undefined);
});
