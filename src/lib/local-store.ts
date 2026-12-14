export type AttendanceStatus = "attended" | "missed" | "cancelled";
export type ScheduleMode = "weekly" | "rotating";

export type LocalClass = {
  id: string;
  name: string;
  room: string | null;
  teacher: string | null;
  color: string | null;
  day_index: number;
  start_time: string;
  end_time: string;
  updated_at: string;
  deleted?: true;
};

export type LocalSchedule = {
  id: string;
  mode: ScheduleMode;
  cycle_days: number | null;
  start_date: string;
  active: true;
  updated_at: string;
};

export type LocalAttendance = {
  class_id: string;
  date: string;
  status: AttendanceStatus;
  updated_at: string;
  deleted?: true;
};

export type LocalState = {
  version: 2;
  schedule: LocalSchedule | null;
  classes: LocalClass[];
  attendance: LocalAttendance[];
};

export type ExportPayload = {
  app: "presence";
  version: 2;
  exported_at: string;
  state: LocalState;
};

export type ImportMode = "merge" | "replace";

export type ImportSummary = {
  mode: ImportMode;
  classes: number;
  attendance: number;
};

export const STORAGE_KEY = "presence.data.v1";
export const SCHEMA_VERSION = 2;

/** Timestamp given to records that predate the `updated_at` field. */
const LEGACY_EPOCH = "1970-01-01T00:00:00.000Z";

const emptyState = (): LocalState => ({
  version: SCHEMA_VERSION,
  schedule: null,
  classes: [],
  attendance: [],
});

function makeId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function nowISO() {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function fallbackTimestamp(schedule: LocalSchedule | null) {
  return schedule?.start_date ? `${schedule.start_date}T00:00:00.000Z` : LEGACY_EPOCH;
}

function timestampOf(record: Record<string, unknown>, fallback: string) {
  return typeof record.updated_at === "string" ? record.updated_at : fallback;
}

/**
 * Accepts both v1 and v2 shapes and returns a v2 state. Records written before
 * `updated_at` existed get a deterministic old timestamp, so any later edit wins
 * during a merge.
 */
function normalizeState(raw: unknown): LocalState | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.classes) || !Array.isArray(raw.attendance)) return null;
  if (typeof raw.version === "number" && raw.version > SCHEMA_VERSION) return null;

  const schedule = isRecord(raw.schedule) ? (raw.schedule as unknown as LocalSchedule) : null;
  const fallback = fallbackTimestamp(schedule);

  const scheduleOut: LocalSchedule | null = schedule
    ? {
        ...schedule,
        updated_at: timestampOf(schedule as unknown as Record<string, unknown>, fallback),
      }
    : null;

  const classes = raw.classes.filter(isRecord).map((c) => ({
    ...(c as unknown as LocalClass),
    updated_at: timestampOf(c, fallback),
  }));

  const attendance = raw.attendance.filter(isRecord).map((a) => ({
    ...(a as unknown as LocalAttendance),
    updated_at: timestampOf(a, fallback),
  }));

  return { version: SCHEMA_VERSION, schedule: scheduleOut, classes, attendance };
}

function read(): LocalState {
  if (typeof window === "undefined") return emptyState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return normalizeState(JSON.parse(raw)) ?? emptyState();
  } catch {
    return emptyState();
  }
}

function write(state: LocalState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable in private browsing or when full.
  }
}

export function getActiveSchedule() {
  const state = read();
  if (!state.schedule) return { schedule: null, classes: [] as LocalClass[] };
  return {
    schedule: state.schedule,
    classes: state.classes.filter((c) => !c.deleted),
  };
}

export type SaveScheduleInput = {
  mode: ScheduleMode;
  cycle_days?: number | null;
  start_date: string;
  /** Pass an existing `id` to edit that class; omit it to create a new one. */
  classes: Array<Omit<LocalClass, "id" | "updated_at"> & { id?: string }>;
};

function sameClass(existing: LocalClass, draft: Omit<LocalClass, "id" | "updated_at">) {
  return (
    existing.name === draft.name &&
    existing.room === draft.room &&
    existing.teacher === draft.teacher &&
    existing.color === draft.color &&
    existing.day_index === draft.day_index &&
    existing.start_time === draft.start_time &&
    existing.end_time === draft.end_time
  );
}

/**
 * Creates the schedule, or edits the one already stored.
 *
 * Editing preserves class ids and attendance history: classes that survive keep
 * their identity (and their timestamp, so a merge does not treat an untouched
 * class as freshly edited), classes that were removed become tombstones so a
 * merge cannot resurrect them, and attendance is never touched.
 */
export function saveSchedule(input: SaveScheduleInput) {
  const state = read();
  const stamp = nowISO();

  const previous = new Map<string, LocalClass>();
  for (const record of state.classes) {
    if (!record.deleted) previous.set(record.id, record);
  }

  const classes: LocalClass[] = [];
  const kept = new Set<string>();

  for (const draft of input.classes) {
    const existing = draft.id ? previous.get(draft.id) : undefined;
    if (existing) {
      kept.add(existing.id);
      classes.push(
        sameClass(existing, draft)
          ? existing
          : { ...existing, ...draft, id: existing.id, updated_at: stamp, deleted: undefined },
      );
    } else {
      classes.push({ ...draft, id: makeId(), updated_at: stamp });
    }
  }

  for (const [id, record] of previous) {
    if (!kept.has(id)) classes.push({ ...record, updated_at: stamp, deleted: true });
  }

  // Keep older tombstones so a later merge with an older backup cannot undo them.
  for (const record of state.classes) {
    if (record.deleted) classes.push(record);
  }

  const schedule: LocalSchedule = {
    id: state.schedule?.id ?? makeId(),
    mode: input.mode,
    cycle_days: input.mode === "rotating" ? (input.cycle_days ?? 6) : null,
    start_date: input.start_date,
    active: true,
    updated_at: stamp,
  };

  write({ version: SCHEMA_VERSION, schedule, classes, attendance: state.attendance });
  return { schedule_id: schedule.id };
}

/** Removes the schedule and every attendance record. Not recoverable. */
export function deleteSchedule() {
  write(emptyState());
  return { ok: true };
}

export function getAttendanceForRange(input: { from: string; to: string }) {
  return read().attendance.filter((a) => a.date >= input.from && a.date <= input.to && !a.deleted);
}

export function setAttendance(input: {
  class_id: string;
  date: string;
  status: AttendanceStatus | null;
}) {
  const state = read();
  const idx = state.attendance.findIndex(
    (a) => a.class_id === input.class_id && a.date === input.date,
  );
  if (input.status === null) {
    // Tombstone rather than remove: a plain delete would be undone by merging
    // with a backup that still has the record.
    if (idx >= 0) {
      state.attendance[idx] = {
        ...state.attendance[idx],
        updated_at: nowISO(),
        deleted: true,
      };
    }
  } else if (idx >= 0) {
    state.attendance[idx] = {
      ...state.attendance[idx],
      status: input.status,
      updated_at: nowISO(),
      deleted: undefined,
    };
  } else {
    state.attendance.push({
      class_id: input.class_id,
      date: input.date,
      status: input.status,
      updated_at: nowISO(),
    });
  }
  write(state);
  return { ok: true };
}

export function markAllForDay(input: {
  date: string;
  class_ids: string[];
  status: "attended" | "missed";
}) {
  const state = read();
  const stamp = nowISO();
  input.class_ids.forEach((class_id) => {
    const idx = state.attendance.findIndex((a) => a.class_id === class_id && a.date === input.date);
    if (idx >= 0) {
      state.attendance[idx] = {
        ...state.attendance[idx],
        status: input.status,
        updated_at: stamp,
        deleted: undefined,
      };
    } else {
      state.attendance.push({
        class_id,
        date: input.date,
        status: input.status,
        updated_at: stamp,
      });
    }
  });
  write(state);
  return { ok: true };
}

/** Newest record wins. Timestamps are ISO 8601, so string order is time order. */
function pickLatest<T extends { updated_at: string }>(a: T, b: T): T {
  return a.updated_at >= b.updated_at ? a : b;
}

export function mergeStates(current: LocalState, incoming: LocalState): LocalState {
  const schedule = !current.schedule
    ? incoming.schedule
    : !incoming.schedule
      ? current.schedule
      : pickLatest(current.schedule, incoming.schedule);

  const classes = new Map<string, LocalClass>();
  for (const c of current.classes) classes.set(c.id, c);
  for (const c of incoming.classes) {
    const existing = classes.get(c.id);
    classes.set(c.id, existing ? pickLatest(existing, c) : c);
  }

  const attendance = new Map<string, LocalAttendance>();
  const keyOf = (a: LocalAttendance) => `${a.class_id}|${a.date}`;
  for (const a of current.attendance) attendance.set(keyOf(a), a);
  for (const a of incoming.attendance) {
    const existing = attendance.get(keyOf(a));
    attendance.set(keyOf(a), existing ? pickLatest(existing, a) : a);
  }

  return {
    version: SCHEMA_VERSION,
    schedule,
    classes: [...classes.values()],
    attendance: [...attendance.values()],
  };
}

export function exportState(): ExportPayload {
  return {
    app: "presence",
    version: SCHEMA_VERSION,
    exported_at: nowISO(),
    state: read(),
  };
}

/** Throws with a user-facing message when the file is not a usable export. */
export function parseExport(text: string): ExportPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  if (!isRecord(parsed)) throw new Error("That file is not a Presence backup.");

  const candidate = isRecord(parsed.state) ? parsed.state : parsed;
  const state = normalizeState(candidate);
  if (!state) throw new Error("That file does not contain Presence data.");

  return {
    app: "presence",
    version: SCHEMA_VERSION,
    exported_at: typeof parsed.exported_at === "string" ? parsed.exported_at : nowISO(),
    state,
  };
}

export function importState(payload: ExportPayload, mode: ImportMode): ImportSummary {
  const next = mode === "replace" ? payload.state : mergeStates(read(), payload.state);
  write(next);
  return {
    mode,
    classes: next.classes.filter((c) => !c.deleted).length,
    attendance: next.attendance.filter((a) => !a.deleted).length,
  };
}
