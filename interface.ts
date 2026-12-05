export interface ProblemInfo {
  label: string;
  weight: number;
}

export interface TeamInfo {
  id: number;
  name: string;
  avatar?: string;
  institution?: string;
  unranked: boolean;
}

export type Medal = 'gold' | 'silver' | 'bronze';
export type MedalQuotas = Record<Medal, number>;

export interface Standing {
  total: number;
  penalty?: number;
  scores: (number | null)[];
}

export interface TeamRow extends Standing {
  pending: number[];
  attempts: number[];
}

export interface CellChange {
  total: number;
  penalty?: number;
  score: number | null;
  pending: number;
  attempts: number;
}

export type Step =
  | { kind: 'frozen' | 'bottom' | 'finish' }
  | { kind: 'team'; team: number }
  | { kind: 'problem'; team: number; problem: number }
  | { kind: 'judge'; team: number; problem: number; verdict: string; before: CellChange; after: CellChange; reorder: boolean; changesResult: boolean }
  | { kind: 'move'; team: number; problem: number; from: number; to: number };

export type Notice = 'no-freeze' | 'no-frozen-submissions' | 'unjudged' | 'standings-mismatch';

export interface ResolverInput {
  name: string;
  rule: 'ioi' | 'strictioi';
  problems: ProblemInfo[];
  teams: TeamInfo[];
  initial: TeamRow[];
  firstBlood: (number | null)[];
  medals?: MedalQuotas;
  steps: Step[];
  notice?: Notice;
}
