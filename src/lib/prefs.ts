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
