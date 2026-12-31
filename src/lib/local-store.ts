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

/**
 * Hard limits for stored and imported data. Imported backups are untrusted
 * files: everything is rebuilt field by field with these bounds so a crafted
 * backup cannot smuggle huge strings, unknown properties or runaway arrays
 * into the store.
 */
const LIMITS = {
  classes: 2_000,
  attendance: 20_000,
  name: 200,
  place: 120,
  color: 32,
  time: 8,
  timestamp: 40,
} as const;

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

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

function cleanId(value: unknown): string | null {
  return typeof value === "string" && ID_RE.test(value) ? value : null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max || hasControlChar(value)) return null;
  return value;
}

function cleanOptionalText(value: unknown, max: number): string | null {
  if (value == null) return null;
  return cleanText(value, max);
}

function cleanDate(value: unknown): string | null {
  return typeof value === "string" && DATE_RE.test(value) ? value : null;
}

function cleanTime(value: unknown): string | null {
  return typeof value === "string" && TIME_RE.test(value) ? value : null;
}

function cleanTimestamp(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length <= LIMITS.timestamp && ISO_RE.test(value)
    ? value
    : fallback;
}

function normalizeSchedule(raw: unknown): LocalSchedule | null {
  if (!isRecord(raw)) return null;
  const id = cleanId(raw.id);
  const mode = raw.mode === "weekly" || raw.mode === "rotating" ? raw.mode : null;
  const start_date = cleanDate(raw.start_date);
  if (!id || !mode || !start_date) return null;

  const fallback = `${start_date}T00:00:00.000Z`;
  const cycle = raw.cycle_days;
  const cycle_days =
    mode === "rotating"
      ? typeof cycle === "number" && Number.isInteger(cycle) && cycle >= 1 && cycle <= 366
        ? cycle
        : 6
      : null;

  return {
    id,
    mode,
    cycle_days,
    start_date,
    active: true,
    updated_at: cleanTimestamp(raw.updated_at, fallback),
  };
}

function normalizeClass(raw: unknown, fallback: string): LocalClass | null {
  if (!isRecord(raw)) return null;
  const id = cleanId(raw.id);
  const name = cleanText(raw.name, LIMITS.name);
  const day_index = raw.day_index;
  const start_time = cleanTime(raw.start_time);
  const end_time = cleanTime(raw.end_time);
  if (
    !id ||
    name === null ||
    name.trim() === "" ||
    !start_time ||
    !end_time ||
    typeof day_index !== "number" ||
    !Number.isInteger(day_index) ||
    day_index < 0 ||
    day_index > 366
  ) {
    return null;
  }

  return {
    id,
    name,
    room: cleanOptionalText(raw.room, LIMITS.place),
    teacher: cleanOptionalText(raw.teacher, LIMITS.place),
    color: cleanOptionalText(raw.color, LIMITS.color),
    day_index,
    start_time,
    end_time,
    updated_at: cleanTimestamp(raw.updated_at, fallback),
    ...(raw.deleted === true ? { deleted: true as const } : {}),
  };
}

function normalizeAttendance(raw: unknown, fallback: string): LocalAttendance | null {
  if (!isRecord(raw)) return null;
  const class_id = cleanId(raw.class_id);
  const date = cleanDate(raw.date);
  const status =
    raw.status === "attended" || raw.status === "missed" || raw.status === "cancelled"
      ? raw.status
      : null;
  if (!class_id || !date || !status) return null;

  return {
    class_id,
    date,
    status,
    updated_at: cleanTimestamp(raw.updated_at, fallback),
    ...(raw.deleted === true ? { deleted: true as const } : {}),
  };
}

/**
 * Accepts both v1 and v2 shapes and returns a v2 state rebuilt from known,
 * bounded fields. Records written before `updated_at` existed get a
 * deterministic old timestamp, so any later edit wins during a merge.
 */
function normalizeState(raw: unknown): LocalState | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.classes) || !Array.isArray(raw.attendance)) return null;
  if (typeof raw.version === "number" && raw.version > SCHEMA_VERSION) return null;

  const schedule = normalizeSchedule(raw.schedule);
  const fallback = schedule ? `${schedule.start_date}T00:00:00.000Z` : LEGACY_EPOCH;

  const classes = raw.classes
    .slice(0, LIMITS.classes)
    .map((c) => normalizeClass(c, fallback))
    .filter((c): c is LocalClass => c !== null);

  const attendance = raw.attendance
    .slice(0, LIMITS.attendance)
    .map((a) => normalizeAttendance(a, fallback))
    .filter((a): a is LocalAttendance => a !== null);

  return { version: SCHEMA_VERSION, schedule, classes, attendance };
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

function localDateISO(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Date of a weekday (Mon = 0) `weeksAgo` weeks back from the current week. */
function sampleDate(dayIndex: number, weeksAgo: number) {
  const now = new Date();
  const offsetFromMonday = (now.getDay() + 6) % 7;
  return localDateISO(
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - offsetFromMonday + dayIndex - weeksAgo * 7,
    ),
  );
}

/**
 * Fills an empty store with a small weekly timetable and some marked sessions,
 * so the app can be tried or tested without typing a schedule first. Refuses to
 * overwrite an existing schedule rather than risk someone's real attendance.
 */
export function loadSampleData() {
  const state = read();
  if (state.schedule) return { ok: false as const };

  const stamp = nowISO();
  const now = new Date();
  const todayIdx = (now.getDay() + 6) % 7;
  const day = (offset: number) => (((todayIdx + offset) % 7) + 7) % 7;

  const laToday = makeId();
  const physicsToday = makeId();
  const laOther = makeId();
  const chemistry = makeId();
  const physicsOther = makeId();

  const classes: LocalClass[] = [
    {
      id: laToday,
      name: "Linear Algebra",
      room: "Room 204",
      teacher: "Dr. Rao",
      color: null,
      day_index: day(0),
      start_time: "15:00",
      end_time: "16:00",
      updated_at: stamp,
    },
    {
      id: physicsToday,
      name: "Physics",
      room: "Lab 2",
      teacher: "Prof. Iyer",
      color: null,
      day_index: day(0),
      start_time: "17:00",
      end_time: "18:00",
      updated_at: stamp,
    },
    {
      id: laOther,
      name: "Linear Algebra",
      room: "Room 204",
      teacher: "Dr. Rao",
      color: null,
      day_index: day(-2),
      start_time: "09:00",
      end_time: "10:30",
      updated_at: stamp,
    },
    {
      id: chemistry,
      name: "Chemistry",
      room: "Lab 1",
      teacher: "Dr. Sen",
      color: null,
      day_index: day(1),
      start_time: "10:00",
      end_time: "11:30",
      updated_at: stamp,
    },
    {
      id: physicsOther,
      name: "Physics",
      room: "Lab 2",
      teacher: "Prof. Iyer",
      color: null,
      day_index: day(-3),
      start_time: "11:00",
      end_time: "12:00",
      updated_at: stamp,
    },
  ];

  const dayIndexById = new Map(classes.map((c) => [c.id, c.day_index]));
  const marks: Array<{
    class_id: string;
    weeksAgo: number;
    status: AttendanceStatus;
  }> = [
    // Linear Algebra: 2 attended, 2 missed -> 50%, below the default 75%.
    { class_id: laOther, weeksAgo: 1, status: "attended" },
    { class_id: laOther, weeksAgo: 2, status: "attended" },
    { class_id: laToday, weeksAgo: 1, status: "missed" },
    { class_id: laToday, weeksAgo: 2, status: "missed" },
    // Physics: 3 attended, 1 cancelled -> 100%.
    { class_id: physicsToday, weeksAgo: 1, status: "attended" },
    { class_id: physicsToday, weeksAgo: 2, status: "attended" },
    { class_id: physicsOther, weeksAgo: 1, status: "attended" },
    { class_id: physicsOther, weeksAgo: 2, status: "cancelled" },
    // Chemistry is intentionally left unmarked.
  ];
  const attendance: LocalAttendance[] = marks.map((mark) => ({
    class_id: mark.class_id,
    date: sampleDate(dayIndexById.get(mark.class_id) ?? 0, mark.weeksAgo),
    status: mark.status,
    updated_at: stamp,
  }));

  const sample: LocalState = {
    version: SCHEMA_VERSION,
    schedule: {
      id: makeId(),
      mode: "weekly",
      cycle_days: null,
      start_date: sampleDate(0, 0),
      active: true,
      updated_at: stamp,
    },
    classes,
    attendance,
  };
  write(sample);
  return { ok: true as const, classes: classes.length, attendance: attendance.length };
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
  if (parsed.app !== undefined && parsed.app !== "presence") {
    throw new Error("That file is not a Presence backup.");
  }

  const candidate = isRecord(parsed.state) ? parsed.state : parsed;
  if (
    (Array.isArray(candidate.classes) && candidate.classes.length > LIMITS.classes) ||
    (Array.isArray(candidate.attendance) && candidate.attendance.length > LIMITS.attendance)
  ) {
    throw new Error("That backup is too large to import.");
  }
  const state = normalizeState(candidate);
  if (!state) throw new Error("That file does not contain Presence data.");

  return {
    app: "presence",
    version: SCHEMA_VERSION,
    exported_at: cleanTimestamp(parsed.exported_at, nowISO()),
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
