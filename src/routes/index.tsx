import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  CalendarCheck2,
  Check,
  Coffee,
  GraduationCap,
  Minus,
  Moon,
  Sun,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Settings2,
  Pencil,
  Copy,
  Download,
  Upload,
  X,
  Settings,
} from "lucide-react";

import {
  getActiveSchedule,
  saveSchedule,
  deleteSchedule,
  getAttendanceForRange,
  setAttendance,
  markAllForDay,
  exportState,
  importState,
  parseExport,
  STORAGE_KEY,
  type LocalClass,
  type LocalSchedule,
  type LocalAttendance,
  type ExportPayload,
  type ImportMode,
} from "@/lib/local-store";
import { applyThemeColor, isNativeApp } from "@/lib/pwa";
import {
  DEFAULT_STATUS_OPTIONS,
  readDefaultStatus,
  writeDefaultStatus,
  readCourseQuotas,
  writeCourseQuotas,
  readGlobalQuota,
  writeGlobalQuota,
  courseKey,
  type CourseQuotas,
  type DefaultStatus,
} from "@/lib/prefs";

export const Route = createFileRoute("/")({
  ssr: false,
  component: AppPage,
});

const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEK_DAYS_FULL = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** Shown on a day with nothing timetabled. Picked by date, so it holds still. */
const EMPTY_DAY_QUIPS = [
  { title: "No classes", note: "The timetable has nothing to say today." },
  { title: "Nothing scheduled", note: "A rare and beautiful sight." },
  { title: "Day off", note: "No lectures, no labs, no early starts." },
  { title: "Blank slate", note: "Spend it on something better than a lecture." },
  { title: "Empty day", note: "The only thing due today is nothing." },
  { title: "Free day", note: "Suspiciously peaceful, isn't it." },
  { title: "Quiet one", note: "No room numbers, no clock-watching." },
  { title: "Nothing on", note: "Sleep in. The building can wait." },
];

type ClassRow = LocalClass;
type Schedule = LocalSchedule;

function todayISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Calendar-day shift. Adding 86400000 drifts across a DST change. */
function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Days since the epoch for a local calendar date, so DST cannot skew it. */
function dayNumber(date: Date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function dayIndexFor(schedule: Schedule, date: Date): number {
  if (schedule.mode === "weekly") {
    return (date.getDay() + 6) % 7;
  }
  const start = new Date(schedule.start_date + "T00:00:00");
  const diffDays = dayNumber(date) - dayNumber(start);
  const cycle = schedule.cycle_days ?? 6;
  return ((diffDays % cycle) + cycle) % cycle;
}

function AppPage() {
  const qc = useQueryClient();
  const scheduleQ = useQuery({
    queryKey: ["schedule"],
    queryFn: getActiveSchedule,
  });

  const dark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const [darkState, setDarkState] = useState(dark);
  const [dataOpen, setDataOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<"today" | "courses">("today");
  const [defaultStatus, setDefaultStatus] = useState<DefaultStatus>(readDefaultStatus);
  const [quotas, setQuotas] = useState<CourseQuotas>(readCourseQuotas);
  const [globalQuota, setGlobalQuota] = useState<number>(readGlobalQuota);

  const changeDefaultStatus = (value: DefaultStatus) => {
    setDefaultStatus(value);
    writeDefaultStatus(value);
  };

  const changeQuota = (course: string, percent: number) => {
    const next = { ...quotas, [course]: Math.min(100, Math.max(0, percent)) };
    setQuotas(next);
    writeCourseQuotas(next);
  };

  const changeGlobalQuota = (percent: number) => {
    const clamped = Math.min(100, Math.max(0, percent));
    setGlobalQuota(clamped);
    writeGlobalQuota(clamped);
  };

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) qc.invalidateQueries();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [qc]);

  // Android's back gesture closes a sheet or editor first, then returns to
  // Today, and only exits the app from the main screen.
  useEffect(() => {
    if (!isNativeApp()) return;
    let cancelled = false;
    let detach: (() => void) | undefined;

    void import("@capacitor/app").then(async ({ App }) => {
      const handle = await App.addListener("backButton", ({ canGoBack }) => {
        if (dataOpen) {
          setDataOpen(false);
        } else if (editing) {
          qc.invalidateQueries();
          setEditing(false);
        } else if (view === "courses") {
          setView("today");
        } else if (canGoBack) {
          window.history.back();
        } else {
          void App.exitApp();
        }
      });
      if (cancelled) void handle.remove();
      else detach = () => void handle.remove();
    });

    return () => {
      cancelled = true;
      detach?.();
    };
  }, [dataOpen, editing, view, qc]);

  const toggleDark = () => {
    const next = !darkState;
    setDarkState(next);
    document.documentElement.classList.toggle("dark", next);
    applyThemeColor(next);
    try {
      localStorage.setItem("presence-theme", next ? "dark" : "light");
    } catch {
      // localStorage can be unavailable in private browsing.
    }
  };

  if (scheduleQ.isLoading) {
    return (
      <div className="min-h-dvh grid place-items-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const active = scheduleQ.data;
  const hasSchedule = Boolean(active?.schedule);
  const showEditor = !hasSchedule || editing;

  return (
    <div
      className={`min-h-dvh bg-background text-foreground font-sans ${
        showEditor
          ? "pb-[calc(2rem+env(safe-area-inset-bottom))]"
          : view === "today"
            ? "pb-[calc(11rem+env(safe-area-inset-bottom))]"
            : "pb-[calc(6rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <TopNav
        dark={darkState}
        onToggleDark={toggleDark}
        onOpenData={() => setDataOpen(true)}
        onEditSchedule={hasSchedule && !editing ? () => setEditing(true) : undefined}
      />

      <main className="max-w-3xl mx-auto pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] py-8">
        {showEditor ? (
          <ScheduleEditor
            schedule={active?.schedule ?? null}
            classes={active?.classes ?? []}
            quotas={quotas}
            defaultQuota={globalQuota}
            onQuotaChange={changeQuota}
            onSaved={() => {
              qc.invalidateQueries();
              setEditing(false);
            }}
            onCancel={
              hasSchedule
                ? () => {
                    qc.invalidateQueries();
                    setEditing(false);
                  }
                : undefined
            }
            onDeleted={() => {
              qc.invalidateQueries();
              setEditing(false);
            }}
          />
        ) : active?.schedule ? (
          view === "today" ? (
            <TodayView
              schedule={active.schedule}
              classes={active.classes}
              defaultStatus={defaultStatus}
              quotas={quotas}
              defaultQuota={globalQuota}
              onEdit={() => setEditing(true)}
            />
          ) : (
            <CoursesView
              classes={active.classes}
              quotas={quotas}
              defaultQuota={globalQuota}
              onQuotaChange={changeQuota}
            />
          )
        ) : null}
      </main>

      <DataSheet
        open={dataOpen}
        onClose={() => setDataOpen(false)}
        onApplied={() => qc.invalidateQueries()}
        defaultStatus={defaultStatus}
        onDefaultStatusChange={changeDefaultStatus}
        defaultQuota={globalQuota}
        onDefaultQuotaChange={changeGlobalQuota}
      />

      {!showEditor && active?.schedule && <BottomTabs view={view} onChange={setView} />}
    </div>
  );
}

function TopNav({
  dark,
  onToggleDark,
  onOpenData,
  onEditSchedule,
}: {
  dark: boolean;
  onToggleDark: () => void;
  onOpenData: () => void;
  onEditSchedule?: () => void;
}) {
  return (
    <nav className="sticky top-0 z-40 pt-[env(safe-area-inset-top)] bg-background/80 backdrop-blur-md border-b border-border">
      <div className="max-w-3xl mx-auto pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] h-16 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="size-8 bg-foreground rounded-md grid place-items-center shrink-0">
            <CalendarCheck2 className="size-4 text-background" />
          </div>
          <span className="font-extrabold tracking-tight text-lg truncate">Presence</span>
          <span className="hidden sm:inline text-xs font-mono text-muted-foreground ml-2 truncate">
            local only
          </span>
        </div>
        <div className="flex items-center gap-1">
          {onEditSchedule && (
            <button
              onClick={onEditSchedule}
              aria-label="Edit schedule"
              title="Edit schedule"
              className="size-11 grid place-items-center rounded-full hover:bg-muted transition-colors"
            >
              <Pencil className="size-4" />
            </button>
          )}
          <button
            onClick={onOpenData}
            aria-label="Settings and backups"
            title="Settings and backups"
            className="size-11 grid place-items-center rounded-full hover:bg-muted transition-colors"
          >
            <Settings className="size-4" />
          </button>
          <button
            onClick={onToggleDark}
            aria-label="Toggle dark mode"
            className="size-11 grid place-items-center rounded-full hover:bg-muted transition-colors"
          >
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </div>
    </nav>
  );
}

function BottomTabs({
  view,
  onChange,
}: {
  view: "today" | "courses";
  onChange: (view: "today" | "courses") => void;
}) {
  const tabs = [
    { key: "today" as const, label: "Today", Icon: CalendarCheck2 },
    { key: "courses" as const, label: "Courses", Icon: GraduationCap },
  ];
  return (
    <nav
      aria-label="View"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-background/90 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div
        role="tablist"
        aria-label="View"
        className="max-w-3xl mx-auto grid grid-cols-2 gap-2 p-2"
      >
        {tabs.map(({ key, label, Icon }) => {
          const active = view === key;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={active}
              onClick={() => onChange(key)}
              className={`h-12 rounded-xl flex items-center justify-center gap-2 text-[11px] font-mono font-bold uppercase tracking-widest transition-colors active:scale-[0.97] ${
                active
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted active:bg-muted"
              }`}
            >
              <Icon className="size-4" />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function TodayView({
  schedule,
  classes,
  defaultStatus,
  quotas,
  defaultQuota,
  onEdit,
}: {
  schedule: Schedule;
  classes: ClassRow[];
  defaultStatus: DefaultStatus;
  quotas: CourseQuotas;
  defaultQuota: number;
  onEdit: () => void;
}) {
  const qc = useQueryClient();
  const [date, setDate] = useState(() => new Date());
  // First day shown in the weekly strip. Starts at the real today so the day
  // you are actually on is the first button after every refresh.
  const [stripStart, setStripStart] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const iso = todayISO(date);
  const dIdx = dayIndexFor(schedule, date);
  const dayCount = schedule.mode === "weekly" ? 7 : (schedule.cycle_days ?? 6);

  const stripDays = useMemo(() => {
    if (schedule.mode === "weekly") {
      return Array.from({ length: 7 }, (_, j) => {
        const dayDate = addDays(stripStart, j);
        const i = (dayDate.getDay() + 6) % 7;
        return {
          key: todayISO(dayDate),
          label: WEEK_DAYS[i],
          sub: String(dayDate.getDate()),
          aria: `${WEEK_DAYS_FULL[i]} ${dayDate.getDate()}`,
          date: dayDate,
          active: dayNumber(dayDate) === dayNumber(date),
        };
      });
    }
    // Cycle mode has no calendar dates, so start the list at the position the
    // current day holds in the cycle and wrap around.
    const todayIdx = dayIndexFor(schedule, new Date());
    return Array.from({ length: dayCount }, (_, k) => {
      const i = (todayIdx + k) % dayCount;
      return {
        key: `day-${i}`,
        label: `Day ${i + 1}`,
        sub: String(i + 1),
        aria: `Day ${i + 1} of the cycle`,
        date: addDays(date, i - dIdx),
        active: i === dIdx,
      };
    });
  }, [schedule, stripStart, date, dIdx, dayCount]);

  const todaysClasses = useMemo(
    () =>
      classes
        .filter((c) => c.day_index === dIdx)
        .sort((a, b) => a.start_time.localeCompare(b.start_time)),
    [classes, dIdx],
  );

  const attQ = useQuery({
    queryKey: ["attendance", iso],
    queryFn: () => getAttendanceForRange({ from: iso, to: iso }),
  });

  // Class id -> course name, for totalling all-time attendance per course.
  const classNames = useMemo(() => new Map(classes.map((c) => [c.id, c.name.trim()])), [classes]);

  // Same query as the Courses tab, so both views share one cached result for
  // each course's overall attendance while you mark today's classes.
  const allAttQ = useQuery({
    queryKey: ["attendance", "all"],
    queryFn: () => getAttendanceForRange({ from: "0001-01-01", to: "9999-12-31" }),
  });

  const statusMap = useMemo(() => {
    const m = new Map<string, "attended" | "missed" | "cancelled">();
    (attQ.data ?? []).forEach((r) => m.set(r.class_id, r.status));
    return m;
  }, [attQ.data]);

  const setMut = useMutation({
    mutationFn: async (input: Parameters<typeof setAttendance>[0]) => setAttendance(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }),
  });

  const markMut = useMutation({
    mutationFn: async (input: Parameters<typeof markAllForDay>[0]) => markAllForDay(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance"] });
      toast.success("Day updated");
    },
  });

  const label =
    schedule.mode === "weekly" ? WEEK_DAYS_FULL[dIdx] : `Day ${dIdx + 1} of ${schedule.cycle_days}`;

  const dateNice = date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

  // A cancelled class did not take place, so it is not an absence: leave it out
  // of the count entirely. Anything unmarked takes the default from Settings,
  // which is how a user who assumes attendance can stop being punished for a
  // class they have not got to yet.
  const statusOf = (classId: string): "attended" | "missed" | "cancelled" | undefined => {
    const marked = statusMap.get(classId);
    if (marked) return marked;
    if (defaultStatus === "present") return "attended";
    if (defaultStatus === "absent") return "missed";
    return undefined;
  };

  const held = todaysClasses.filter((c) => {
    const status = statusOf(c.id);
    return status !== undefined && status !== "cancelled";
  });
  const attended = held.filter((c) => statusOf(c.id) === "attended").length;
  const pct = held.length ? Math.round((attended / held.length) * 100) : null;
  const quip = EMPTY_DAY_QUIPS[dayNumber(date) % EMPTY_DAY_QUIPS.length];

  return (
    <>
      <div className="flex items-end justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="text-[11px] font-mono text-muted-foreground uppercase tracking-widest">
            {schedule.mode === "weekly" ? "Weekly" : "Rotating"} · {label}
          </div>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight truncate">
            {dateNice}
          </h1>
        </div>
        <div
          aria-live="polite"
          className="shrink-0 rounded-2xl border border-border bg-surface px-3.5 py-2 text-center"
        >
          <div className="text-xl font-extrabold leading-none text-primary font-mono">
            {pct === null ? "—" : `${pct}%`}
          </div>
          <div className="text-[10px] font-mono text-muted-foreground uppercase mt-1">
            {pct === null ? "no classes" : "present"}
          </div>
        </div>
      </div>

      {/* Pinned: the day switcher is the most used control, and a week strip
          saves repeated arrow taps. */}
      <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-30 -mt-1 pt-1 pb-3 bg-background space-y-1.5">
        <div
          className={
            schedule.mode === "weekly"
              ? "grid grid-cols-7 gap-1.5"
              : "flex gap-1.5 overflow-x-auto pb-0.5"
          }
        >
          {stripDays.map((day) => {
            const active = day.active;
            return (
              <button
                key={day.key}
                onClick={() => setDate(day.date)}
                aria-current={active ? "date" : undefined}
                aria-label={day.aria}
                className={`h-12 shrink-0 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${
                  schedule.mode === "weekly" ? "min-w-0" : "w-14"
                } ${
                  active
                    ? "bg-foreground text-background border-foreground shadow-sm"
                    : "bg-surface border-border text-muted-foreground"
                }`}
              >
                <span className="text-[9px] font-mono uppercase tracking-wide opacity-70 leading-none">
                  {schedule.mode === "weekly" ? day.label : `Day ${day.sub}`}
                </span>
                <span className="text-sm font-extrabold leading-none">{day.sub}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              setDate(addDays(date, -dayCount));
              setStripStart((s) => addDays(s, -dayCount));
            }}
            aria-label={schedule.mode === "weekly" ? "Previous week" : "Previous cycle"}
            className="size-11 shrink-0 grid place-items-center rounded-xl bg-surface border border-border text-muted-foreground active:scale-90 transition-transform"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            onClick={() => {
              setDate(new Date());
              const now = new Date();
              setStripStart(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
            }}
            className="flex-1 h-11 rounded-xl bg-surface border border-border text-[10px] font-mono font-semibold uppercase tracking-widest text-muted-foreground active:scale-[0.98] transition-transform"
          >
            Today
          </button>
          <button
            onClick={() => {
              setDate(addDays(date, dayCount));
              setStripStart((s) => addDays(s, dayCount));
            }}
            aria-label={schedule.mode === "weekly" ? "Next week" : "Next cycle"}
            className="size-11 shrink-0 grid place-items-center rounded-xl bg-surface border border-border text-muted-foreground active:scale-90 transition-transform"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>

      {todaysClasses.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl py-12 px-6 text-center">
          <div className="mx-auto size-11 rounded-full bg-muted grid place-items-center">
            <Coffee className="size-5 text-muted-foreground" />
          </div>
          <p className="font-bold text-[15px] mt-3">{quip.title}</p>
          <p className="text-sm text-muted-foreground mt-1 max-w-[32ch] mx-auto">{quip.note}</p>
          <button
            onClick={onEdit}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-foreground px-5 h-11 font-bold text-sm text-background active:scale-95 transition-transform"
          >
            <Settings2 className="size-4" /> Edit schedule
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {todaysClasses.map((c) => {
              const key = courseKey(c.name);
              const standing = courseStanding(allAttQ.data ?? [], classNames, key);
              const quota = quotas[key] ?? defaultQuota;
              const meets = standing.pct !== null && standing.pct >= quota - 1e-9;
              return (
                <motion.div
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="p-4 bg-surface border border-border rounded-2xl"
                >
                  <div className="flex items-start gap-3">
                    <div className="shrink-0 rounded-lg bg-muted px-2.5 py-1.5 text-center">
                      <div className="font-mono text-xs font-bold leading-none">
                        {c.start_time.slice(0, 5)}
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground leading-none mt-1">
                        {c.end_time.slice(0, 5)}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold text-[15px] leading-snug truncate">{c.name}</h3>
                      {(c.room || c.teacher) && (
                        <p className="text-xs font-mono text-muted-foreground uppercase truncate mt-1">
                          {[c.room, c.teacher].filter(Boolean).join(" • ")}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                        Course minimum {quota}%
                      </div>
                      <p className="text-xs leading-snug mt-0.5">
                        {quotaHint(standing.pct, standing.held, standing.attended, quota)}
                      </p>
                    </div>
                    <div
                      className={`shrink-0 font-mono text-lg font-extrabold leading-none ${
                        standing.pct === null
                          ? "text-muted-foreground"
                          : meets
                            ? "text-attended"
                            : "text-missed"
                      }`}
                    >
                      {standing.pct === null ? "—" : `${Math.floor(standing.pct)}%`}
                    </div>
                  </div>
                  <StatusPills
                    status={statusMap.get(c.id)}
                    onSelect={(s) =>
                      setMut.mutate({
                        class_id: c.id,
                        date: iso,
                        status: statusMap.get(c.id) === s ? null : s,
                      })
                    }
                  />
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {todaysClasses.length > 0 && (
        <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 px-4 pt-6 pb-3 bg-gradient-to-t from-background via-background/95 to-transparent z-30">
          <div className="max-w-3xl mx-auto grid grid-cols-2 gap-3">
            <button
              disabled={markMut.isPending}
              onClick={() =>
                markMut.mutate({
                  date: iso,
                  class_ids: todaysClasses.map((c) => c.id),
                  status: "attended",
                })
              }
              className="h-16 bg-foreground text-background rounded-2xl active:scale-[0.97] transition-transform shadow-lg font-extrabold text-sm flex flex-col items-center justify-center gap-1 disabled:opacity-60"
            >
              <span className="text-[9px] font-mono uppercase tracking-[0.2em] opacity-60">
                Mark all
              </span>
              <span className="flex items-center gap-1.5">
                <Check className="size-4" strokeWidth={3} /> PRESENT
              </span>
            </button>
            <button
              disabled={markMut.isPending}
              onClick={() =>
                markMut.mutate({
                  date: iso,
                  class_ids: todaysClasses.map((c) => c.id),
                  status: "missed",
                })
              }
              className="h-16 bg-surface border border-border text-foreground rounded-2xl active:scale-[0.97] transition-transform shadow-lg font-extrabold text-sm flex flex-col items-center justify-center gap-1 disabled:opacity-60"
            >
              <span className="text-[9px] font-mono uppercase tracking-[0.2em] opacity-40">
                Mark all
              </span>
              <span className="flex items-center gap-1.5">
                <X className="size-4" strokeWidth={3} /> ABSENT
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function StatusPills({
  status,
  onSelect,
}: {
  status?: "attended" | "missed" | "cancelled";
  onSelect: (s: "attended" | "missed" | "cancelled") => void;
}) {
  const items: {
    key: "attended" | "missed" | "cancelled";
    label: string;
    Icon: typeof Check;
  }[] = [
    { key: "attended", label: "Present", Icon: Check },
    { key: "missed", label: "Absent", Icon: X },
    { key: "cancelled", label: "Cancelled", Icon: Minus },
  ];
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {items.map(({ key, label, Icon }) => {
        const active = status === key;
        const activeCls =
          key === "attended"
            ? "border-attended bg-attended/15 text-attended ring-2 ring-attended/25"
            : key === "missed"
              ? "border-missed bg-missed/15 text-missed ring-2 ring-missed/25"
              : "border-cancelled bg-cancelled/15 text-cancelled ring-2 ring-cancelled/30";
        return (
          <button
            key={key}
            onClick={() => onSelect(key)}
            aria-pressed={active}
            className={`h-11 rounded-xl flex items-center justify-center gap-1.5 border text-[11px] font-bold uppercase tracking-wider transition-all active:scale-95 ${
              active ? activeCls : "border-border text-muted-foreground active:bg-muted"
            }`}
          >
            <Icon className="size-3.5 shrink-0 max-[360px]:hidden" strokeWidth={3} />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

type DraftClass = {
  /** Stable React key so editing does not lose focus when rows are inserted. */
  key: string;
  id?: string;
  name: string;
  room: string;
  teacher: string;
  day_index: number;
  start_time: string;
  end_time: string;
};

function draftKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toDrafts(classes: ClassRow[]): DraftClass[] {
  return [...classes]
    .sort((a, b) => a.day_index - b.day_index || a.start_time.localeCompare(b.start_time))
    .map((c) => ({
      key: c.id,
      id: c.id,
      name: c.name,
      room: c.room ?? "",
      teacher: c.teacher ?? "",
      day_index: c.day_index,
      start_time: c.start_time.slice(0, 5),
      end_time: c.end_time.slice(0, 5),
    }));
}

function ScheduleEditor({
  schedule,
  classes,
  quotas,
  defaultQuota,
  onQuotaChange,
  onSaved,
  onCancel,
  onDeleted,
}: {
  schedule: Schedule | null;
  classes: ClassRow[];
  quotas: CourseQuotas;
  defaultQuota: number;
  onQuotaChange: (course: string, percent: number) => void;
  onSaved: () => void;
  onCancel?: () => void;
  onDeleted?: () => void;
}) {
  const isEdit = Boolean(schedule);
  const [mode, setMode] = useState<"weekly" | "rotating">(schedule?.mode ?? "weekly");
  const [cycleDays, setCycleDays] = useState(schedule?.cycle_days ?? 6);
  const [startDate, setStartDate] = useState(schedule?.start_date ?? todayISO());
  const [drafts, setDrafts] = useState<DraftClass[]>(() => toDrafts(classes));
  const [openDays, setOpenDays] = useState<Set<number>>(
    () => new Set(drafts.map((c) => c.day_index)),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dayCount = mode === "weekly" ? 7 : cycleDays;
  const dayLabel = (i: number) => (mode === "weekly" ? WEEK_DAYS[i] : `Day ${i + 1}`);

  // Shortening a rotating cycle would strand classes on days that no longer exist.
  useEffect(() => {
    setDrafts((current) =>
      current.every((c) => c.day_index < dayCount)
        ? current
        : current.map((c) => (c.day_index < dayCount ? c : { ...c, day_index: dayCount - 1 })),
    );
  }, [dayCount]);

  const groups = useMemo(
    () =>
      Array.from({ length: dayCount }, (_, day) => ({
        day,
        items: drafts
          .map((draft, index) => ({ draft, index }))
          .filter((item) => item.draft.day_index === day),
      })),
    [drafts, dayCount],
  );

  const toggleDay = (day: number) =>
    setOpenDays((previous) => {
      const next = new Set(previous);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });

  const addToDay = (day: number) => {
    setDrafts((d) => [
      ...d,
      {
        key: draftKey(),
        name: "",
        room: "",
        teacher: "",
        day_index: day,
        start_time: "09:00",
        end_time: "10:00",
      },
    ]);
    setOpenDays((previous) => new Set(previous).add(day));
  };

  const updateDraft = (i: number, patch: Partial<DraftClass>) =>
    setDrafts((d) => d.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const moveDraft = (i: number, day: number) => {
    updateDraft(i, { day_index: day });
    // Show the destination, otherwise the row looks like it vanished.
    setOpenDays((previous) => new Set(previous).add(day));
  };
  const removeDraft = (i: number) => setDrafts((d) => d.filter((_, idx) => idx !== i));
  const duplicateDraft = (i: number) => {
    const source = drafts[i];
    if (!source) return;
    // A copy is a new class: it gets a fresh id on save, so attendance history
    // recorded against the original is not inherited.
    const copy: DraftClass = {
      ...source,
      key: draftKey(),
      id: undefined,
      name: `${source.name} (copy)`,
    };
    setDrafts((d) => [...d.slice(0, i + 1), copy, ...d.slice(i + 1)]);
    setOpenDays((previous) => new Set(previous).add(copy.day_index));
  };

  const save = () => {
    const valid = drafts.filter((c) => c.name.trim().length > 0);
    if (valid.length === 0) {
      toast.error("Add at least one class");
      return;
    }
    const backwards = valid.find((c) => c.end_time <= c.start_time);
    if (backwards) {
      toast.error(`${backwards.name.trim()}: end time must be after the start time`);
      return;
    }
    saveSchedule({
      mode,
      cycle_days: mode === "rotating" ? cycleDays : undefined,
      start_date: startDate,
      classes: valid.map((c) => ({
        id: c.id,
        name: c.name.trim(),
        room: c.room.trim() || null,
        teacher: c.teacher.trim() || null,
        color: null,
        day_index: c.day_index,
        start_time: c.start_time,
        end_time: c.end_time,
      })),
    });
    toast.success(isEdit ? "Schedule updated" : "Schedule saved on this device");
    onSaved();
  };

  return (
    <div>
      <div className="mb-8">
        <div className="text-xs font-mono uppercase tracking-widest text-muted-foreground mb-1">
          {isEdit ? "Schedule settings" : "Schedule setup"}
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">
          {isEdit ? "Edit your schedule" : "Configure your schedule"}
        </h1>
        <p className="text-muted-foreground mt-2 text-sm max-w-[52ch]">
          {isEdit
            ? "Change times, rooms or days. Attendance you have already recorded is kept."
            : "Pick how your term is structured, then add your classes. Everything stays in this browser."}
        </p>
      </div>

      <div className="bg-surface border border-border rounded-2xl p-5 mb-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label
            className={`p-4 rounded-xl border cursor-pointer transition-colors ${
              mode === "weekly" ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
            }`}
          >
            <input
              type="radio"
              className="sr-only"
              checked={mode === "weekly"}
              onChange={() => setMode("weekly")}
            />
            <div className="font-bold">Recurring weekly</div>
            <div className="text-xs text-muted-foreground mt-1">
              Same classes every week (Mon–Sun).
            </div>
          </label>
          <label
            className={`p-4 rounded-xl border cursor-pointer transition-colors ${
              mode === "rotating" ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
            }`}
          >
            <input
              type="radio"
              className="sr-only"
              checked={mode === "rotating"}
              onChange={() => setMode("rotating")}
            />
            <div className="font-bold">Rotating cycle</div>
            <div className="text-xs text-muted-foreground mt-1">
              Day 1..Day N cycles that repeat.
            </div>
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {mode === "rotating" && (
            <div>
              <label className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                Cycle length
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={cycleDays}
                onChange={(e) => setCycleDays(Number(e.target.value) || 6)}
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 h-11 text-sm"
              />
            </div>
          )}
          <div>
            <label className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              Start date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-input bg-background px-3 h-11 text-sm"
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        {drafts.length === 0 && (
          <p className="text-sm text-muted-foreground px-1">
            No classes yet. Open a day and tap + to add one.
          </p>
        )}

        {groups.map(({ day, items }) => {
          const open = openDays.has(day);
          return (
            <div key={day} className="bg-surface border border-border rounded-xl overflow-hidden">
              <div className="flex items-center pr-1">
                <button
                  onClick={() => toggleDay(day)}
                  aria-expanded={open}
                  className="flex-1 min-w-0 flex items-center gap-2 px-4 py-3 text-left hover:bg-muted/60 transition-colors"
                >
                  <ChevronRight
                    className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                      open ? "rotate-90" : ""
                    }`}
                  />
                  <span className="font-bold text-sm truncate">{dayLabel(day)}</span>
                  <span className="ml-auto pl-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground shrink-0">
                    {items.length === 0
                      ? "empty"
                      : `${items.length} ${items.length === 1 ? "class" : "classes"}`}
                  </span>
                </button>
                <button
                  onClick={() => addToDay(day)}
                  aria-label={`Add a class on ${dayLabel(day)}`}
                  title="Add class"
                  className="size-11 shrink-0 grid place-items-center rounded-lg hover:bg-muted text-muted-foreground"
                >
                  <Plus className="size-4" />
                </button>
              </div>

              {open && (
                <div className="border-t border-border p-3 space-y-2">
                  {items.length === 0 && (
                    <p className="text-xs text-muted-foreground px-1 py-1">
                      Nothing scheduled on {dayLabel(day)}.
                    </p>
                  )}
                  {items.map(({ draft: c, index: i }) => {
                    const course = courseKey(c.name);
                    const quota = course ? (quotas[course] ?? defaultQuota) : defaultQuota;
                    return (
                      <div
                        key={c.key}
                        className="bg-background border border-border rounded-xl p-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
                      >
                        <input
                          aria-label="Class name"
                          autoCapitalize="words"
                          autoComplete="off"
                          enterKeyHint="next"
                          spellCheck={false}
                          className="col-span-2 rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          placeholder="Class name"
                          value={c.name}
                          onChange={(e) => updateDraft(i, { name: e.target.value })}
                        />
                        <input
                          aria-label="Room"
                          autoCapitalize="words"
                          autoComplete="off"
                          autoCorrect="off"
                          enterKeyHint="next"
                          spellCheck={false}
                          className="rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          placeholder="Room"
                          value={c.room}
                          onChange={(e) => updateDraft(i, { room: e.target.value })}
                        />
                        <input
                          aria-label="Teacher"
                          autoCapitalize="words"
                          autoComplete="off"
                          autoCorrect="off"
                          enterKeyHint="done"
                          spellCheck={false}
                          className="rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          placeholder="Teacher"
                          value={c.teacher}
                          onChange={(e) => updateDraft(i, { teacher: e.target.value })}
                        />
                        <select
                          aria-label="Day"
                          className="rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          value={c.day_index}
                          onChange={(e) => moveDraft(i, Number(e.target.value))}
                        >
                          {Array.from({ length: dayCount }).map((_, di) => (
                            <option key={di} value={di}>
                              {dayLabel(di)}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="Start time"
                          type="time"
                          className="rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          value={c.start_time}
                          onChange={(e) => updateDraft(i, { start_time: e.target.value })}
                        />
                        <input
                          aria-label="End time"
                          type="time"
                          className="rounded-lg border border-input bg-background px-3 h-11 text-sm"
                          value={c.end_time}
                          onChange={(e) => updateDraft(i, { end_time: e.target.value })}
                        />
                        <div className="col-span-2 sm:col-span-1 flex gap-2">
                          <button
                            onClick={() => duplicateDraft(i)}
                            className="flex-1 h-11 flex items-center justify-center gap-2 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:bg-muted active:scale-95 transition-transform sm:border-0"
                            aria-label="Duplicate class"
                            title="Duplicate class"
                          >
                            <Copy className="size-4 shrink-0" />
                            <span className="sm:hidden">Duplicate</span>
                          </button>
                          <button
                            onClick={() => removeDraft(i)}
                            className="flex-1 h-11 flex items-center justify-center gap-2 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:bg-muted active:scale-95 transition-transform sm:border-0"
                            aria-label="Remove class"
                            title="Remove class"
                          >
                            <Trash2 className="size-4 shrink-0" />
                            <span className="sm:hidden">Remove</span>
                          </button>
                        </div>
                        <div className="col-span-2 sm:col-span-4 rounded-lg border border-border/70 bg-surface px-3 py-2">
                          <div className="flex items-center justify-between gap-3">
                            <label
                              htmlFor={`quota-${c.key}`}
                              className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground"
                            >
                              Minimum attendance
                            </label>
                            <span className="font-mono text-xs font-bold">
                              {course ? `${quota}%` : "—"}
                            </span>
                          </div>
                          <input
                            id={`quota-${c.key}`}
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={quota}
                            disabled={!course}
                            onChange={(e) => onQuotaChange(course, Number(e.target.value))}
                            aria-label={`Minimum attendance for ${c.name.trim() || "this class"}`}
                            aria-valuetext={course ? `${quota}%` : "Name the class first"}
                            className="mt-1 w-full h-9 accent-foreground cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                          {!course && (
                            <p className="text-[11px] text-muted-foreground">
                              Name the class to set its minimum.
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Pinned so saving never requires scrolling past every day folder. */}
      <div className="sticky bottom-0 z-20 mt-8 rounded-2xl border border-border bg-surface/95 backdrop-blur-md p-2 shadow-lg flex gap-2">
        {onCancel && (
          <button
            onClick={onCancel}
            className="shrink-0 rounded-xl border border-border px-5 h-12 font-semibold text-sm hover:bg-muted active:scale-[0.98] transition-transform"
          >
            Cancel
          </button>
        )}
        <button
          onClick={save}
          disabled={drafts.length === 0}
          className="flex-1 sm:flex-none sm:px-10 rounded-xl bg-foreground text-background h-12 font-extrabold text-sm disabled:opacity-40 active:scale-[0.98] transition-transform"
        >
          {isEdit ? "Save changes" : "Save schedule"} ({drafts.filter((d) => d.name.trim()).length})
        </button>
      </div>

      {isEdit && onDeleted && (
        <div className="mt-10 border-t border-border pt-5">
          <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Danger zone
          </div>
          <p className="text-sm text-muted-foreground mt-2 max-w-[52ch]">
            Deleting the schedule also removes every attendance record on this device. Export a
            backup first if you want to keep them.
          </p>
          {confirmDelete ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => {
                  deleteSchedule();
                  toast.success("Schedule deleted");
                  onDeleted();
                }}
                className="h-11 inline-flex items-center rounded-xl bg-missed px-4 font-bold text-xs uppercase tracking-wider text-white active:scale-[0.98] transition-transform"
              >
                Yes, delete everything
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="h-11 inline-flex items-center rounded-xl border border-border px-4 font-semibold text-xs uppercase tracking-wider hover:bg-muted active:scale-[0.98] transition-transform"
              >
                Keep it
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl border border-missed/40 px-4 font-bold text-xs uppercase tracking-wider text-missed hover:bg-missed/10 active:scale-[0.98] transition-transform"
            >
              <Trash2 className="size-3.5" /> Delete schedule
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type CourseStanding = {
  attended: number;
  missed: number;
  cancelled: number;
  held: number;
  pct: number | null;
};

/** Overall attendance for one course (matched by normalized name), excluding cancellations. */
function courseStanding(
  records: LocalAttendance[],
  nameById: Map<string, string>,
  key: string,
): CourseStanding {
  let attended = 0;
  let missed = 0;
  let cancelled = 0;
  for (const record of records) {
    const name = nameById.get(record.class_id);
    if (!name || courseKey(name) !== key) continue;
    if (record.status === "attended") attended += 1;
    else if (record.status === "missed") missed += 1;
    else cancelled += 1;
  }
  const held = attended + missed;
  return { attended, missed, cancelled, held, pct: held ? (attended / held) * 100 : null };
}

/** One sentence of arithmetic: how far you are from the minimum, or how much slack. */
function quotaHint(pct: number | null, held: number, attended: number, quota: number) {
  if (pct === null) return "Mark a class to start tracking.";
  if (quota <= 0) return "No minimum set.";
  // 0.8 * 6 is 4.000000000000003 in binary floating point, and a bare ceil would
  // then ask for one class too many.
  const slack = 1e-9;
  if (pct >= quota - slack) {
    const canMiss = Math.max(0, Math.floor(attended / (quota / 100) + slack) - held);
    if (canMiss === 0) return `Right at the ${quota}% line. The next miss drops you below.`;
    return `Can miss ${canMiss} more and stay at ${quota}%.`;
  }
  if (quota >= 100) return "100% is required, and this course is already below it.";
  const needed = Math.max(
    0,
    Math.ceil(((quota / 100) * held - attended) / (1 - quota / 100) - slack),
  );
  return `Attend ${needed} more to reach ${quota}%.`;
}

function CoursesView({
  classes,
  quotas,
  defaultQuota,
  onQuotaChange,
}: {
  classes: ClassRow[];
  quotas: CourseQuotas;
  defaultQuota: number;
  onQuotaChange: (course: string, percent: number) => void;
}) {
  const attQ = useQuery({
    queryKey: ["attendance", "all"],
    queryFn: () => getAttendanceForRange({ from: "0001-01-01", to: "9999-12-31" }),
  });

  const courses = useMemo(() => {
    const nameById = new Map(classes.map((c) => [c.id, c.name.trim()]));
    const byCourse = new Map<
      string,
      { name: string; attended: number; missed: number; cancelled: number }
    >();

    for (const item of classes) {
      const name = item.name.trim();
      if (!name) continue;
      const key = courseKey(name);
      if (!byCourse.has(key)) byCourse.set(key, { name, attended: 0, missed: 0, cancelled: 0 });
    }

    for (const record of attQ.data ?? []) {
      const name = nameById.get(record.class_id);
      if (!name) continue;
      const entry = byCourse.get(courseKey(name));
      if (!entry) continue;
      if (record.status === "attended") entry.attended += 1;
      else if (record.status === "missed") entry.missed += 1;
      else entry.cancelled += 1;
    }

    return [...byCourse.entries()]
      .map(([key, entry]) => {
        const held = entry.attended + entry.missed;
        return {
          key,
          ...entry,
          held,
          pct: held ? (entry.attended / held) * 100 : null,
          quota: quotas[key] ?? defaultQuota,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [classes, attQ.data, quotas, defaultQuota]);

  const totalAttended = courses.reduce((sum, course) => sum + course.attended, 0);
  const totalHeld = courses.reduce((sum, course) => sum + course.held, 0);

  return (
    <div>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
          Courses
        </h2>
        <div className="text-[11px] font-mono text-muted-foreground">
          {totalHeld === 0 ? "nothing marked yet" : `${totalAttended} of ${totalHeld} attended`}
        </div>
      </div>

      <div className="space-y-3">
        {courses.map((course) => {
          const meets = course.pct !== null && course.pct >= course.quota;
          return (
            <div key={course.key} className="rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-[15px] leading-snug truncate">{course.name}</h3>
                  <p className="text-[11px] font-mono uppercase text-muted-foreground mt-1">
                    {course.attended} attended · {course.missed} missed
                    {course.cancelled > 0 ? ` · ${course.cancelled} cancelled` : ""}
                  </p>
                </div>
                <div
                  className={`shrink-0 font-mono text-2xl font-extrabold leading-none ${
                    course.pct === null
                      ? "text-muted-foreground"
                      : meets
                        ? "text-attended"
                        : "text-missed"
                  }`}
                >
                  {course.pct === null ? "—" : `${Math.floor(course.pct)}%`}
                </div>
              </div>

              <div className="relative mt-3 h-2 rounded-full bg-muted">
                {course.pct !== null && (
                  <div
                    className={`absolute inset-y-0 left-0 rounded-full ${
                      meets ? "bg-attended" : "bg-missed"
                    }`}
                    style={{ width: `${Math.min(100, course.pct)}%` }}
                  />
                )}
                <div
                  aria-hidden
                  className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground/45"
                  style={{ left: `calc(${course.quota}% - 1px)` }}
                />
              </div>

              <p className="mt-2.5 text-sm">
                {quotaHint(course.pct, course.held, course.attended, course.quota)}
              </p>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  Minimum
                </span>
                <div
                  role="group"
                  aria-label={`Minimum attendance for ${course.name}`}
                  className="flex items-center gap-1"
                >
                  <button
                    onClick={() => onQuotaChange(course.key, course.quota - 5)}
                    disabled={course.quota <= 0}
                    aria-label={`Lower minimum for ${course.name}`}
                    className="size-9 grid place-items-center rounded-lg border border-border text-muted-foreground active:scale-90 transition-transform disabled:opacity-40"
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <span className="w-12 text-center font-mono text-xs font-bold">
                    {course.quota}%
                  </span>
                  <button
                    onClick={() => onQuotaChange(course.key, course.quota + 5)}
                    disabled={course.quota >= 100}
                    aria-label={`Raise minimum for ${course.name}`}
                    className="size-9 grid place-items-center rounded-lg border border-border text-muted-foreground active:scale-90 transition-transform disabled:opacity-40"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Refuse giant files before reading them into memory. Normal backups are tiny. */
const MAX_BACKUP_BYTES = 2 * 1024 * 1024;

function DataSheet({
  open,
  onClose,
  onApplied,
  defaultStatus,
  onDefaultStatusChange,
  defaultQuota,
  onDefaultQuotaChange,
}: {
  open: boolean;
  onClose: () => void;
  onApplied: () => void;
  defaultStatus: DefaultStatus;
  onDefaultStatusChange: (value: DefaultStatus) => void;
  defaultQuota: number;
  onDefaultQuotaChange: (value: number) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [pending, setPending] = useState<ExportPayload | null>(null);

  useEffect(() => {
    if (!open) setPending(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    // The sheet is fixed, but without this the page behind it scrolls too -
    // obvious and annoying on a phone, where the drag starts on the backdrop.
    const trigger = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      trigger?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const backup = async () => {
    const payload = exportState();
    const json = JSON.stringify(payload, null, 2);
    const filename = `presence-${payload.exported_at.slice(0, 10)}.json`;

    if (isNativeApp()) {
      try {
        // Android WebView ignores <a download> on blobs, so write the file to
        // the app cache and open the system share sheet (Save to Files, Drive,
        // or send it to another device).
        const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
        const { Share } = await import("@capacitor/share");
        const written = await Filesystem.writeFile({
          // The Android FileProvider is scoped to cache/exports, so only
          // backups written here can be handed to the share sheet.
          path: `exports/${filename}`,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
          recursive: true,
        });
        await Share.share({
          title: "Presence backup",
          dialogTitle: "Save or share your backup",
          files: [written.uri],
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not export the backup";
        // Backing out of the share sheet is a normal choice, not a failure.
        if (!/cancel/i.test(message)) toast.error(message);
      }
      return;
    }

    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("Backup downloaded");
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      toast.error("That backup file is too large.");
      return;
    }
    try {
      setPending(parseExport(await file.text()));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read that file");
    }
  };

  const apply = (mode: ImportMode) => {
    if (!pending) return;
    const summary = importState(pending, mode);
    toast.success(
      mode === "merge"
        ? `Merged ${summary.classes} classes and ${summary.attendance} attendance records`
        : `Restored ${summary.classes} classes and ${summary.attendance} attendance records`,
    );
    setPending(null);
    onApplied();
    onClose();
  };

  const counts = pending
    ? {
        classes: pending.state.classes.filter((c) => !c.deleted).length,
        attendance: pending.state.attendance.filter((a) => !a.deleted).length,
      }
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-foreground/30 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="data-sheet-title"
        tabIndex={-1}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        onClick={(event) => event.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-surface border border-border rounded-t-2xl sm:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl outline-none"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-muted-foreground/25 sm:hidden" />
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
              Presence
            </div>
            <h2 id="data-sheet-title" className="text-xl font-extrabold tracking-tight mt-1">
              Settings
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="size-10 grid place-items-center rounded-full hover:bg-muted text-muted-foreground shrink-0 -mt-1 -mr-1"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-5">
          <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Default status
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            A class you have not marked yet counts as this in the daily percentage.
          </p>
          <div
            role="radiogroup"
            aria-label="Default status for classes you have not marked"
            className="mt-3 grid grid-cols-3 gap-2"
          >
            {DEFAULT_STATUS_OPTIONS.map((option) => {
              const active = defaultStatus === option.value;
              return (
                <button
                  key={option.value}
                  role="radio"
                  aria-checked={active}
                  onClick={() => onDefaultStatusChange(option.value)}
                  className={`h-11 rounded-xl border text-[11px] font-bold uppercase tracking-wider transition-all active:scale-95 ${
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">
            Cancelled classes are never counted, whichever option you pick.
          </p>
        </div>

        <div className="mt-6 border-t border-border pt-5">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="global-quota"
              className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground"
            >
              Course minimum
            </label>
            <span className="font-mono text-xs font-bold">{defaultQuota}%</span>
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            Every course uses this unless you give it a minimum of its own.
          </p>
          <input
            id="global-quota"
            type="range"
            min={0}
            max={100}
            step={5}
            value={defaultQuota}
            onChange={(event) => onDefaultQuotaChange(Number(event.target.value))}
            aria-valuetext={`${defaultQuota}%`}
            className="mt-3 w-full h-11 accent-foreground cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-muted-foreground">
            <span>0%</span>
            <span>50%</span>
            <span>100%</span>
          </div>
        </div>

        <div className="mt-6 border-t border-border pt-5">
          <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Backup and restore
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            Everything stays in this browser. Download a backup before clearing site data or moving
            to another device.
          </p>

          <div className="mt-4 space-y-2">
            <button
              onClick={() => void backup()}
              className="w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-foreground text-background font-extrabold text-sm active:scale-[0.98] transition-transform"
            >
              <Download className="size-4" /> Export backup
            </button>
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 h-12 rounded-xl border border-border font-semibold text-sm hover:bg-muted active:scale-[0.98] transition-transform"
            >
              <Upload className="size-4" /> Import backup
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
        </div>

        {counts && (
          <div className="mt-4 rounded-xl border border-border p-4">
            <div className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
              Backup contents
            </div>
            <p className="text-sm mt-2">
              <span className="font-bold">{counts.classes}</span> classes ·{" "}
              <span className="font-bold">{counts.attendance}</span> attendance records
            </p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <button
                onClick={() => apply("merge")}
                className="h-11 rounded-lg bg-foreground text-background font-bold text-xs uppercase tracking-wider active:scale-95 transition-transform"
              >
                Merge
              </button>
              <button
                onClick={() => apply("replace")}
                className="h-11 rounded-lg border border-border font-bold text-xs uppercase tracking-wider hover:bg-muted active:scale-95 transition-transform"
              >
                Replace
              </button>
            </div>
            <p className="text-[10px] font-mono text-muted-foreground uppercase mt-2">
              Merge keeps the newest version of each record
            </p>
          </div>
        )}
      </motion.div>
    </div>
  );
}
