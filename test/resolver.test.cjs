const assert = require('node:assert/strict');
const { test } = require('node:test');
const { advancePlayback, buildTimeline, openPlayback, rankBoard } = require('../resolver.ts');

function submit(problem, score, frozen = false, subtasks = undefined) {
  return { problem, score, frozen, subtasks, unjudged: false, verdict: score === 100 ? 'AC' : 'WA' };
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

function replay(teams, problemCount, hasFreeze = true) {
  const data = { teams: teams.map(({ info }) => info), ...buildTimeline(teams, problemCount, hasFreeze) };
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
  const { data, snapshots } = replay(teams, 2);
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
  const { data, snapshots } = replay(teams, 1);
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
  const { data, snapshots } = replay(teams, 1);
  assert.deepEqual(data.steps.filter(({ kind }) => kind === 'move').map(({ from, to }) => [from, to]), [[0, 1], [1, 0]]);
  assert.deepEqual(snapshots.at(-1).ranking.ranks, [1, 2]);
  assert.deepEqual(rankBoard(snapshots.at(-1).rows, data.teams).order, [0, 1]);
});

test('static and blocked boards have no playable outcome', () => {
  assert.equal(replay([], 1, false).data.notice, 'no-freeze');
  assert.equal(replay([team(1, [submit(0, 50)])], 1).data.notice, 'no-frozen-submissions');
  const waiting = replay([team(1, [{ ...submit(0, 90, true), unjudged: true }])], 1).data;
  assert.equal(waiting.notice, 'unjudged');
  assert.deepEqual(waiting.steps, [{ kind: 'frozen' }]);
  const mismatch = replay([team(1, [submit(0, 90, true)], undefined, false, { total: 50, scores: [50] })], 1).data;
  assert.equal(mismatch.notice, 'standings-mismatch');
  assert.deepEqual(mismatch.steps, [{ kind: 'frozen' }]);
});
