import {
  avatar, ContestModel, ContestNotEndedError, Context, NotFoundError, PERM, RecordModel, Schema,
  STATUS, STATUS_SHORT_TEXTS, UserModel,
} from 'hydrooj';
import type { ContestJournalEntry } from 'hydrooj';
import type { ResolverInput, Standing } from './interface';
import { buildTimeline } from './resolver';

export const Config = Schema.object({
  requireEditPerm: Schema.boolean().default(true).description('Require contest edit permission for resolver page'),
});

const rules = ['ioi', 'strictioi'];
const unfinished = new Set<number>([STATUS.STATUS_WAITING, STATUS.STATUS_FETCHED, STATUS.STATUS_COMPILING, STATUS.STATUS_JUDGING]);

function isUnjudged(status: number) {
  return !Number.isFinite(status) || unfinished.has(status);
}

export function apply(ctx: Context, config: ReturnType<typeof Config>) {
  ctx.inject(['scoreboard'], ({ scoreboard }) => {
    scoreboard.addView('ioi-resolver', 'IOI Resolver', { tdoc: 'tdoc' }, {
      async display({ tdoc }) {
        if (tdoc.rule !== 'ioi' && tdoc.rule !== 'strictioi') throw new NotFoundError('View ioi-resolver not found');
        if (!ContestModel.isDone(tdoc)) throw new ContestNotEndedError(tdoc.domainId, tdoc.docId);
        if (!this.user.own(tdoc)) {
          if (config.requireEditPerm) this.checkPerm(PERM.PERM_EDIT_CONTEST);
          else this.checkPerm(PERM.PERM_VIEW_CONTEST_HIDDEN_SCOREBOARD);
        }

        const teams = await ContestModel.getMultiStatus(tdoc.domainId, { docId: tdoc.docId }).toArray();
        const [users, records] = await Promise.all([
          UserModel.getList(tdoc.domainId, teams.map((team) => team.uid)),
          // StrictIOI rewrites journal status to an aggregate subtask status. Use the record's actual verdict.
          tdoc.rule === 'strictioi'
            ? RecordModel.getMulti(tdoc.domainId, { contest: tdoc.docId }, { projection: { _id: 1, status: 1 } }).toArray()
            : [],
        ]);
        const recordStatuses = new Map(records.map((record) => [record._id.toHexString(), record.status]));
        const unlock = { ...tdoc, unlocked: true };
        const begin = tdoc.beginAt.getTime();
        const end = tdoc.endAt.getTime();
        const lock = tdoc.lockAt?.getTime() ?? end;
        const hasFreeze = lock < end;
        const usePenalty = ContestModel.hasIoiPenalty?.(tdoc) ?? false;
        const indices = new Map(tdoc.pids.map((pid, index) => [pid, index]));
        const weights = tdoc.pids.map((pid) => tdoc.score?.[pid] || 100);
        const rule = ContestModel.RULES[tdoc.rule];

        const score = (standing: { score?: number; penalty?: number; detail?: Record<number, { score?: number }> }): Standing => ({
          total: standing.score ?? 0,
          ...(usePenalty ? { penalty: standing.penalty ?? 0 } : {}),
          scores: tdoc.pids.map((pid, index) => {
            const points = standing.detail?.[pid]?.score;
            if (points === undefined) return null;
            return usePenalty ? ContestModel.scaleIoiScore(tdoc, pid, points) : (weights[index] * points) / 100;
          }),
        });

        const inputs = teams.map((team) => {
          const user = users[team.uid];
          const start = tdoc.duration ? Math.max(begin, team.startAt?.getTime() ?? begin) : begin;
          const durationEnd = tdoc.duration ? start + Math.floor(tdoc.duration * 3_600_000) : end;
          const stop = Math.min(end, team.endAt?.getTime() ?? durationEnd, durationEnd);
          const journal = [...(team.journal ?? [])].sort((a, b) => a.rid.toHexString().localeCompare(b.rid.toHexString()));
          const evaluate = (entries: ContestJournalEntry[]) => {
            // Native StrictIOI stat mutates journal entries. Each replay must start from the original values.
            const copy = entries.map((entry) => ({ ...entry }));
            const standing = usePenalty
              ? ContestModel.getIoiPenaltyStanding(unlock, { ...team, journal: copy })
              : rule.stat(unlock, copy);
            return score(standing);
          };
          const submissions = journal.flatMap((entry) => {
            const time = entry.rid.getTimestamp().getTime();
            const problem = indices.get(entry.pid);
            if (problem === undefined || time < start || time > stop) return [];
            const id = entry.rid.toHexString();
            const status = recordStatuses.get(id) ?? entry.status;
            return [{
              id, entry, problem, frozen: hasFreeze && time > lock, unjudged: isUnjudged(status),
              verdict: STATUS_SHORT_TEXTS[status] ?? '已评测',
            }];
          });
          return {
            info: {
              id: team.uid, name: user?.displayName || user?.uname || `U${team.uid}`,
              avatar: avatar(user?.avatar), institution: user?.school, unranked: !!team.unrank,
            },
            submissions,
            official: usePenalty || ContestModel.isLocked(tdoc) ? evaluate(journal) : score(team),
            evaluate: (entries: typeof submissions) => evaluate(entries.map(({ entry }) => entry)),
          };
        });

        const payload: ResolverInput = {
          name: tdoc.title, rule: tdoc.rule,
          medals: tdoc.rule === 'ioi' ? tdoc.ioiMedals : undefined,
          problems: weights.map((weight, index) => {
            let label = '';
            for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) label = String.fromCharCode(65 + (n - 1) % 26) + label;
            return { label, weight };
          }),
          teams: inputs.map(({ info }) => info),
          ...buildTimeline(inputs, weights, hasFreeze),
        };
        this.response.addHeader('Cache-Control', 'private, no-store');
        this.response.body = { payload };
        this.response.template = 'resolver.html';
      },
      supportedRules: rules,
    });
  });
}
