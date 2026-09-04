/**
 * Scenario engine (agent-source.md T-420..424): event validation + run scoring.
 * Scoring: quizzes (60%) + alarm response time (25%) + final-state match (15%).
 */

import type { ScenarioEvent } from "./contracts";

export interface RunLog {
  quizAnswers: { eventId: string; selectedIndex: number; correct: boolean; timeMs: number }[];
  alarmAck: { eventId: string; timeMs: number }[];
  finalStates: Record<string, Record<string, unknown>>;
  interactions: { componentId: string; componentTag: string | null; action: string; timeMs: number }[];
}

export interface ScoreBreakdown {
  quizzes: { earned: number; possible: number; detail: string[] };
  alarms: { earned: number; possible: number; detail: string[] };
  finalStates: { earned: number; possible: number; detail: string[] };
}

export interface ScoreResult {
  total: number;
  breakdown: ScoreBreakdown;
  feedback: string[];
}

export function scoreRun(
  events: ScenarioEvent[],
  expectedStates: Record<string, Record<string, unknown>>,
  log: RunLog
): ScoreResult {
  const quizzes = events.filter((e) => e.type === "Quiz");
  const alarms = events.filter((e) => e.type === "Alarm");
  const expectedIds = Object.keys(expectedStates);
  const feedback: string[] = [];

  // Quizzes: 60 pts
  const quizPossible = quizzes.length;
  let quizEarned = 0;
  const quizDetail: string[] = [];
  for (const q of quizzes) {
    const ans = log.quizAnswers.find((a) => a.eventId === q.id);
    if (ans?.correct) {
      quizEarned += 1;
      quizDetail.push(`✓ ${q.title} — correct`);
    } else {
      quizDetail.push(
        `✗ ${q.title} — ${ans ? `answered option ${ans.selectedIndex + 1}, correct was ${(q.quiz?.correctIndex ?? 0) + 1}` : "not answered"}`
      );
    }
  }

  // Alarms: 25 pts — full credit under 15s, linear decay to 0 at 60s
  const alarmPossible = alarms.length;
  let alarmEarned = 0;
  const alarmDetail: string[] = [];
  for (const a of alarms) {
    const ack = log.alarmAck.find((x) => x.eventId === a.id);
    if (!ack) {
      alarmDetail.push(`✗ ${a.title} — never acknowledged`);
      continue;
    }
    const t = ack.timeMs / 1000;
    const credit = t <= 15 ? 1 : Math.max(0, 1 - (t - 15) / 45);
    alarmEarned += credit;
    alarmDetail.push(
      credit >= 1
        ? `✓ ${a.title} — acknowledged in ${t.toFixed(1)}s`
        : `△ ${a.title} — slow response ${t.toFixed(1)}s (partial credit ${(credit * 100).toFixed(0)}%)`
    );
  }

  // Final states: 15 pts
  let stateEarned = 0;
  const stateDetail: string[] = [];
  for (const id of expectedIds) {
    const exp = expectedStates[id];
    const got = log.finalStates[id];
    const match = got !== undefined && JSON.stringify(got) === JSON.stringify(exp);
    if (match) stateEarned += 1;
    else stateDetail.push(`✗ Component ${id}: expected ${JSON.stringify(exp)}, got ${got ? JSON.stringify(got) : "no action"}`);
  }
  if (expectedIds.length && stateEarned === expectedIds.length) {
    stateDetail.push("✓ All target end-states achieved");
  }

  const total =
    (quizPossible ? (quizEarned / quizPossible) * 60 : 0) +
    (alarmPossible ? (alarmEarned / alarmPossible) * 25 : 0) +
    (expectedIds.length ? (stateEarned / expectedIds.length) * 15 : 0);

  if (quizPossible === 0 && alarmPossible === 0 && expectedIds.length === 0) {
    feedback.push("Observation run completed — no scored objectives configured.");
  } else {
    if (quizEarned === quizPossible && quizPossible > 0) feedback.push("Perfect quiz score — strong process understanding.");
    else if (quizPossible > 0) feedback.push("Review the quiz explanations in the run log to close knowledge gaps.");
    if (alarmEarned < alarmPossible) feedback.push("Practice alarm response — aim to acknowledge within 15 seconds.");
    if (stateEarned < expectedIds.length) feedback.push("Some target end-states were not reached — revisit the procedure steps.");
  }

  return {
    total: Math.round(total * 10) / 10,
    breakdown: {
      quizzes: { earned: quizEarned, possible: quizPossible, detail: quizDetail },
      alarms: { earned: Number(alarmEarned.toFixed(2)), possible: alarmPossible, detail: alarmDetail },
      finalStates: { earned: stateEarned, possible: expectedIds.length, detail: stateDetail },
    },
    feedback,
  };
}
