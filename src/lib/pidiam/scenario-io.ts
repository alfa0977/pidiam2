/**
 * Scenario request-body parsing shared by POST /scenarios and
 * PUT /scenarios/[id]. Lenient but typed: unknown in, validated
 * ScenarioInput fields out. R12: contracts are law.
 */
import { isPlainObject } from "./http";
import type { QuizQuestion, ScenarioEventType, TimelineEvent } from "./types";

/** Validated subset of ScenarioDoc fields a client may send. */
export interface ScenarioInput {
  name: string;
  description: string | null;
  pidId: string | null;
  difficultyLevel: string;
  initialStates: Record<string, unknown>;
  events: TimelineEvent[];
  learningObjectives: string[];
  quizzes: QuizQuestion[];
}

const EVENT_TYPES: ReadonlySet<string> = new Set([
  "ValveAction",
  "PumpAction",
  "ControllerAction",
  "Alarm",
  "Info",
  "Quiz",
]);

/** Parse a TimelineEvent[] body value (null → invalid). */
export function parseEvents(raw: unknown): TimelineEvent[] | null {
  if (!Array.isArray(raw)) return null;
  const out: TimelineEvent[] = [];
  for (const e of raw) {
    if (!isPlainObject(e)) return null;
    const type =
      typeof e.type === "string" && EVENT_TYPES.has(e.type)
        ? (e.type as ScenarioEventType)
        : "Info";
    out.push({
      id: typeof e.id === "string" ? e.id : `evt-${out.length + 1}`,
      type,
      at_s: typeof e.at_s === "number" ? e.at_s : 0,
      ...(typeof e.targetTag === "string" ? { targetTag: e.targetTag } : {}),
      payload: isPlainObject(e.payload) ? e.payload : {},
    });
  }
  return out;
}

/** Parse a QuizQuestion[] body value (null → invalid). */
export function parseQuizzes(raw: unknown): QuizQuestion[] | null {
  if (!Array.isArray(raw)) return null;
  const out: QuizQuestion[] = [];
  for (const q of raw) {
    if (!isPlainObject(q)) return null;
    if (typeof q.prompt !== "string" || q.prompt.length === 0) return null;
    if (!Array.isArray(q.options) || q.options.some((o) => typeof o !== "string")) {
      return null;
    }
    if (q.options.length === 0) return null;
    out.push({
      id: typeof q.id === "string" ? q.id : `q-${out.length + 1}`,
      prompt: q.prompt,
      options: q.options as string[],
      correct_index:
        typeof q.correct_index === "number" ? q.correct_index : 0,
      explanation: typeof q.explanation === "string" ? q.explanation : "",
      weight: typeof q.weight === "number" ? q.weight : 100,
    });
  }
  return out;
}

export type ScenarioParse =
  | { ok: true; value: Partial<ScenarioInput> }
  | { ok: false; error: string };

/**
 * Validate a scenario create/update body. Fields are optional except
 * `name` (required when opts.requireName). Unknown fields are ignored.
 */
export function parseScenarioInput(
  body: unknown,
  opts: { requireName: boolean },
): ScenarioParse {
  if (!isPlainObject(body)) {
    return { ok: false, error: "expected a JSON object body" };
  }
  const value: Partial<ScenarioInput> = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length === 0) {
      return { ok: false, error: "name must be a non-empty string" };
    }
    value.name = body.name.trim();
  } else if (opts.requireName) {
    return { ok: false, error: "name is required" };
  }

  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== "string") {
      return { ok: false, error: "description must be a string or null" };
    }
    value.description = body.description;
  }

  if (body.pidId !== undefined) {
    if (body.pidId !== null && typeof body.pidId !== "string") {
      return { ok: false, error: "pidId must be a string or null" };
    }
    value.pidId = body.pidId;
  }

  if (body.difficultyLevel !== undefined) {
    if (typeof body.difficultyLevel !== "string") {
      return { ok: false, error: "difficultyLevel must be a string" };
    }
    value.difficultyLevel = body.difficultyLevel;
  }

  if (body.initialStates !== undefined) {
    if (!isPlainObject(body.initialStates)) {
      return { ok: false, error: "initialStates must be an object" };
    }
    value.initialStates = body.initialStates;
  }

  if (body.events !== undefined) {
    const events = parseEvents(body.events);
    if (!events) {
      return { ok: false, error: "events must be an array of {id, type, at_s, payload}" };
    }
    value.events = events;
  }

  if (body.learningObjectives !== undefined) {
    if (
      !Array.isArray(body.learningObjectives) ||
      body.learningObjectives.some((o) => typeof o !== "string")
    ) {
      return { ok: false, error: "learningObjectives must be an array of strings" };
    }
    value.learningObjectives = body.learningObjectives as string[];
  }

  if (body.quizzes !== undefined) {
    const quizzes = parseQuizzes(body.quizzes);
    if (!quizzes) {
      return {
        ok: false,
        error: "quizzes must be an array of {prompt, options, correct_index, explanation, weight}",
      };
    }
    value.quizzes = quizzes;
  }

  return { ok: true, value };
}
