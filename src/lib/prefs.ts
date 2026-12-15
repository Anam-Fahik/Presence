/**
 * Device preferences. Kept apart from the attendance store on purpose: they are
 * how this phone shows things, not records to back up or merge.
 */

export type DefaultStatus = "absent" | "present" | "ignore";

const KEY = "presence.default-status.v1";

export const DEFAULT_STATUS_OPTIONS: { value: DefaultStatus; label: string }[] = [
  { value: "absent", label: "Absent" },
  { value: "present", label: "Present" },
  { value: "ignore", label: "Ignore" },
];

/** How an unmarked class counts in today's percentage. */
export function readDefaultStatus(): DefaultStatus {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === "absent" || stored === "present" || stored === "ignore") return stored;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return "absent";
}

export function writeDefaultStatus(value: DefaultStatus) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // The setting falls back to the default next launch.
  }
}

/** Per-course minimum attendance, keyed by the course name. */
export type CourseQuotas = Record<string, number>;

const QUOTA_KEY = "presence.course-quotas.v1";
export const DEFAULT_QUOTA = 75;

/** One key per course name, so "Linear Algebra " and "linear algebra" match. */
export function courseKey(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function readCourseQuotas(): CourseQuotas {
  try {
    const raw = localStorage.getItem(QUOTA_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const quotas: CourseQuotas = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        quotas[key] = Math.min(100, Math.max(0, Math.round(value)));
      }
    }
    return quotas;
  } catch {
    return {};
  }
}

export function writeCourseQuotas(quotas: CourseQuotas) {
  try {
    localStorage.setItem(QUOTA_KEY, JSON.stringify(quotas));
  } catch {
    // The quotas fall back to the default next launch.
  }
}

const GLOBAL_QUOTA_KEY = "presence.default-quota.v1";

/** The minimum every course uses unless it has one of its own. */
export function readGlobalQuota(): number {
  try {
    const raw = localStorage.getItem(GLOBAL_QUOTA_KEY);
    if (raw !== null) {
      const value = Number(raw);
      if (Number.isFinite(value)) return Math.min(100, Math.max(0, Math.round(value)));
    }
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return DEFAULT_QUOTA;
}

export function writeGlobalQuota(value: number) {
  try {
    localStorage.setItem(GLOBAL_QUOTA_KEY, String(value));
  } catch {
    // The value falls back to the default next launch.
  }
}
