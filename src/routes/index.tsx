import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  CalendarCheck2,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Coffee,
  GraduationCap,
  Minus,
  Moon,
  Sun,
  Plus,
  Smartphone,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Settings2,
  Pencil,
  Copy,
  Download,
  Upload,
  WifiOff,
  X,
  Settings,
} from "lucide-react";

import {
  getActiveSchedule,
  saveSchedule,
  deleteSchedule,
  loadSampleData,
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

function timeToMinutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function formatDuration(totalMinutes: number) {
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function haptic(pattern: number | number[] = 8) {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(pattern);
  } catch {
    // Haptics are a nicety, not a requirement.
  }
}

function meetsQuota(pct: number | null, quota: number) {
  return pct !== null && pct >= quota - 1e-9;
}

function formatShortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

type ViewKey = "today" | "courses";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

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
  const [view, setView] = useState<ViewKey>("today");
  const [todayResetKey, setTodayResetKey] = useState(0);
  const [defaultStatus, setDefaultStatus] = useState<DefaultStatus>(readDefaultStatus);
  const [quotas, setQuotas] = useState<CourseQuotas>(readCourseQuotas);
  const [globalQuota, setGlobalQuota] = useState<number>(readGlobalQuota);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);

  const goToday = useCallback(() => {
    setView("today");
    setTodayResetKey((key) => key + 1);
    window.scrollTo({ top: 0 });
  }, []);

  const changeView = (next: ViewKey) => {
    if (next === "today") {
      goToday();
      return;
    }
    setView("courses");
    window.scrollTo({ top: 0 });
  };

  const installApp = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
    } catch {
      // The browser can withdraw the prompt; the app keeps working as a website.
    }
    setInstallPrompt(null);
  };

  const loadSample = () => {
    const result = loadSampleData();
    if (!result.ok) {
      toast.error("Delete your current schedule first to load the sample");
      return;
    }
    setTodayResetKey((key) => key + 1);
    setView("today");
    void qc.invalidateQueries();
    window.scrollTo({ top: 0 });
    toast.success("Sample timetable loaded — 5 classes across 3 courses");
  };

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

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      toast.success("Back online");
    };
    const onOffline = () => {
      setOnline(false);
      toast("Offline", {
        description: "Presence keeps working. Everything stays on this device.",
      });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      toast.success("Presence installed");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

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
        online={online}
        onHome={!showEditor && active?.schedule ? goToday : undefined}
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
            onLoadSample={hasSchedule ? undefined : loadSample}
          />
        ) : active?.schedule ? (
          view === "today" ? (
            <TodayView
              schedule={active.schedule}
              classes={active.classes}
              defaultStatus={defaultStatus}
              quotas={quotas}
              defaultQuota={globalQuota}
              resetKey={todayResetKey}
              onEdit={() => setEditing(true)}
            />
          ) : (
            <CoursesView
              mode={active.schedule.mode}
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
        canInstall={Boolean(installPrompt) && !isNativeApp()}
        onInstall={() => void installApp()}
      />

      {!showEditor && active?.schedule && <BottomTabs view={view} onChange={changeView} />}
    </div>
  );
}

function TopNav({
  online,
  onHome,
  dark,
  onToggleDark,
  onOpenData,
  onEditSchedule,
}: {
  online: boolean;
  onHome?: () => void;
  dark: boolean;
  onToggleDark: () => void;
  onOpenData: () => void;
  onEditSchedule?: () => void;
}) {
  const brand = (
    <>
      <div className="size-8 bg-foreground rounded-md grid place-items-center shrink-0">
        <CalendarCheck2 className="size-4 text-background" />
      </div>
      <span className="font-extrabold tracking-tight text-lg truncate">Presence</span>
    </>
  );

  return (
    <nav className="sticky top-0 z-40 pt-[env(safe-area-inset-top)] bg-background/80 backdrop-blur-md border-b border-border">
      <div className="max-w-3xl mx-auto pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] h-16 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {onHome ? (
            <button
              type="button"
              onClick={onHome}
              aria-label="Presence — go to today"
              title="Go to today"
              className="flex min-w-0 items-center gap-2 rounded-xl -ml-1 pl-1 pr-1.5 py-1 hover:bg-muted/70 active:scale-[0.98] transition-transform"
            >
              {brand}
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2">{brand}</div>
          )}
          {!online ? (
            <span
              title="Offline — Presence keeps working"
              className="inline-flex shrink-0 items-center gap-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground"
            >
              <WifiOff className="size-3.5" />
              <span className="hidden sm:inline">Offline</span>
            </span>
          ) : (
            <span className="hidden sm:inline text-xs font-mono text-muted-foreground ml-1 truncate">
              local only
            </span>
          )}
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
            title="Toggle dark mode"
            className="size-11 grid place-items-center rounded-full hover:bg-muted transition-colors"
          >
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </div>
    </nav>
  );
}

function BottomTabs({ view, onChange }: { view: ViewKey; onChange: (view: ViewKey) => void }) {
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
              aria-label={key === "today" ? "Today — return to the current day" : label}
              title={key === "today" ? "Return to the current day" : undefined}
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
  resetKey,
  onEdit,
}: {
  schedule: Schedule;
  classes: ClassRow[];
  defaultStatus: DefaultStatus;
  quotas: CourseQuotas;
  defaultQuota: number;
  resetKey: number;
  onEdit: () => void;
}) {
  const qc = useQueryClient();
  const [now, setNow] = useState(() => new Date());
  const [date, setDate] = useState(() => new Date());
  // First day shown in the weekly strip. Starts at the real today so the day
  // you are actually on is the first button after every refresh.
  const [stripStart, setStripStart] = useState(() => {
    const base = new Date();
    return new Date(base.getFullYear(), base.getMonth(), base.getDate());
  });
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const iso = todayISO(date);
  const isToday = todayISO(now) === iso;
  const dIdx = dayIndexFor(schedule, date);
  const dayCount = schedule.mode === "weekly" ? 7 : (schedule.cycle_days ?? 6);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const jumpToToday = useCallback(() => {
    const fresh = new Date();
    setNow(fresh);
    setDate(fresh);
    setStripStart(new Date(fresh.getFullYear(), fresh.getMonth(), fresh.getDate()));
    window.scrollTo({ top: 0 });
  }, []);

  // Tapping the Today tab (or the Presence logo) bumps resetKey. It works even
  // when Today is already the active view and the user has browsed elsewhere.
  useEffect(() => {
    const fresh = new Date();
    setNow(fresh);
    setDate(fresh);
    setStripStart(new Date(fresh.getFullYear(), fresh.getMonth(), fresh.getDate()));
  }, [resetKey]);

  const selectDate = useCallback(
    (next: Date) => {
      const normalized = new Date(next.getFullYear(), next.getMonth(), next.getDate());
      setDate(normalized);
      if (schedule.mode === "weekly") {
        setStripStart((start) => {
          const diff = dayNumber(normalized) - dayNumber(start);
          if (diff < 0) return normalized;
          if (diff > 6) return addDays(normalized, -6);
          return start;
        });
      }
    },
    [schedule.mode],
  );

  const stepDay = useCallback(
    (days: number) => {
      selectDate(addDays(date, days));
    },
    [date, selectDate],
  );

  // Desktop shortcuts: arrows step a day, T returns to the real today. Skip
  // anything that would steal typing from a field or a dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[aria-modal="true"]')) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepDay(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepDay(1);
      } else if (event.key === "t" || event.key === "T") {
        event.preventDefault();
        jumpToToday();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [jumpToToday, stepDay]);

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
          dayIndex: i,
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
        dayIndex: i,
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

  // Tiny dots under the strip dates: green once every class that day is
  // marked and none was missed, red if anything was missed, amber if partial.
  const stripMarkers = useMemo(() => {
    const marksByDate = new Map<string, Map<string, LocalAttendance["status"]>>();
    for (const record of allAttQ.data ?? []) {
      let dayMarks = marksByDate.get(record.date);
      if (!dayMarks) {
        dayMarks = new Map();
        marksByDate.set(record.date, dayMarks);
      }
      dayMarks.set(record.class_id, record.status);
    }
    const idsByDay = new Map<number, string[]>();
    for (const item of classes) {
      const list = idsByDay.get(item.day_index);
      if (list) list.push(item.id);
      else idsByDay.set(item.day_index, [item.id]);
    }
    const markers = new Map<string, "attended" | "missed" | "partial" | "none">();
    for (const day of stripDays) {
      const ids = idsByDay.get(day.dayIndex);
      if (!ids || ids.length === 0) continue;
      const marks = marksByDate.get(todayISO(day.date));
      if (!marks) {
        markers.set(day.key, "none");
        continue;
      }
      let anyMissed = false;
      let anyMarked = false;
      let anyUnmarked = false;
      for (const id of ids) {
        const status = marks.get(id);
        if (!status) {
          anyUnmarked = true;
          continue;
        }
        anyMarked = true;
        if (status === "missed") anyMissed = true;
      }
      markers.set(
        day.key,
        anyMissed
          ? "missed"
          : anyMarked && !anyUnmarked
            ? "attended"
            : anyMarked
              ? "partial"
              : "none",
      );
    }
    return markers;
  }, [stripDays, classes, allAttQ.data]);

  const setMut = useMutation({
    mutationFn: async (input: Parameters<typeof setAttendance>[0]) => setAttendance(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }),
  });

  const markMut = useMutation({
    mutationFn: async (input: Parameters<typeof markAllForDay>[0]) => markAllForDay(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance"] });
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

  // Cancelled classes are left alone by mark-all, and Undo puts every explicit
  // mark back exactly as it was (including "was unmarked").
  const markable = todaysClasses.filter((c) => statusMap.get(c.id) !== "cancelled");
  const markAll = (status: "attended" | "missed") => {
    const ids = markable.map((c) => c.id);
    if (ids.length === 0) return;
    const previous = ids.map((id) => ({ class_id: id, status: statusMap.get(id) ?? null }));
    markMut.mutate(
      { date: iso, class_ids: ids, status },
      {
        onSuccess: () => {
          haptic(12);
          toast.success(
            `${status === "attended" ? "Present" : "Absent"} · ${ids.length} ${
              ids.length === 1 ? "class" : "classes"
            }`,
            {
              id: "mark-all",
              action: {
                label: "Undo",
                onClick: () => {
                  previous.forEach((item) =>
                    setAttendance({ class_id: item.class_id, date: iso, status: item.status }),
                  );
                  toast.success("Reverted");
                  void qc.invalidateQueries({ queryKey: ["attendance"] });
                },
              },
            },
          );
        },
      },
    );
  };

  // Live "now / up next" context, only while looking at the real today.
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const liveClass = isToday
    ? todaysClasses.find((c) => {
        if (statusMap.get(c.id) === "cancelled") return false;
        const start = timeToMinutes(c.start_time);
        const end = timeToMinutes(c.end_time);
        return nowMin >= start && nowMin < end;
      })
    : undefined;
  const nextClass = isToday
    ? todaysClasses.find(
        (c) => statusMap.get(c.id) !== "cancelled" && timeToMinutes(c.start_time) > nowMin,
      )
    : undefined;
  let nowBanner: { tone: "live" | "next" | "done"; title: string; detail: string } | null = null;
  if (isToday && todaysClasses.length > 0) {
    if (liveClass) {
      nowBanner = {
        tone: "live",
        title: `${liveClass.name} in progress`,
        detail: `Ends at ${liveClass.end_time.slice(0, 5)}${
          liveClass.room ? ` · ${liveClass.room}` : ""
        }`,
      };
    } else if (nextClass) {
      const startsIn = timeToMinutes(nextClass.start_time) - nowMin;
      nowBanner = {
        tone: "next",
        title: `Next: ${nextClass.name}`,
        detail: `${nextClass.start_time.slice(0, 5)} · ${
          startsIn <= 1 ? "starting now" : `in ${formatDuration(startsIn)}`
        }${nextClass.room ? ` · ${nextClass.room}` : ""}`,
      };
    } else {
      nowBanner = {
        tone: "done",
        title: "Done for today",
        detail: "All of today's classes have finished.",
      };
    }
  }

  return (
    <>
      <div className="flex items-end justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-muted-foreground uppercase tracking-widest">
            <span className="truncate">
              {schedule.mode === "weekly" ? "Weekly" : "Rotating"} · {label}
            </span>
            {isToday && (
              <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
                Today
              </span>
            )}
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
            const marker = stripMarkers.get(day.key);
            const markerCls =
              marker === "attended"
                ? "bg-attended"
                : marker === "missed"
                  ? "bg-missed"
                  : marker === "partial"
                    ? "bg-cancelled"
                    : marker === "none"
                      ? "bg-current opacity-35"
                      : "";
            return (
              <button
                key={day.key}
                onClick={() => selectDate(day.date)}
                aria-current={active ? "date" : undefined}
                aria-label={
                  marker === "attended"
                    ? `${day.aria}, all marked`
                    : marker === "missed"
                      ? `${day.aria}, has an absence`
                      : marker === "partial"
                        ? `${day.aria}, partly marked`
                        : marker === "none"
                          ? `${day.aria}, unmarked`
                          : day.aria
                }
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
                {marker && <span aria-hidden className={`size-1.5 rounded-full ${markerCls}`} />}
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
            title={schedule.mode === "weekly" ? "Previous week" : "Previous cycle"}
            className="size-11 shrink-0 grid place-items-center rounded-xl bg-surface border border-border text-muted-foreground active:scale-90 transition-transform"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            onClick={jumpToToday}
            title="Return to the current day"
            className={`flex-1 min-w-0 h-11 rounded-xl border text-[10px] font-mono font-semibold uppercase tracking-widest active:scale-[0.98] transition-transform ${
              isToday
                ? "bg-surface border-border text-muted-foreground"
                : "bg-foreground border-foreground text-background shadow-sm"
            }`}
          >
            {isToday ? "Today" : "Back to today"}
          </button>
          <label
            title="Jump to date"
            className="relative size-11 shrink-0 grid place-items-center rounded-xl bg-surface border border-border text-muted-foreground active:scale-90 transition-transform cursor-pointer focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
          >
            <CalendarDays className="size-4" aria-hidden />
            <input
              type="date"
              value={iso}
              onChange={(event) => {
                if (!event.target.value) return;
                const picked = new Date(`${event.target.value}T00:00:00`);
                if (!Number.isNaN(picked.getTime())) selectDate(picked);
              }}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker?.();
                } catch {
                  // Fall back to the browser's normal date field behaviour.
                }
              }}
              aria-label="Jump to date"
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
          <button
            onClick={() => {
              setDate(addDays(date, dayCount));
              setStripStart((s) => addDays(s, dayCount));
            }}
            aria-label={schedule.mode === "weekly" ? "Next week" : "Next cycle"}
            title={schedule.mode === "weekly" ? "Next week" : "Next cycle"}
            className="size-11 shrink-0 grid place-items-center rounded-xl bg-surface border border-border text-muted-foreground active:scale-90 transition-transform"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>

      <div
        style={{ touchAction: "pan-y pinch-zoom" }}
        onTouchStart={(event) => {
          if (event.touches.length !== 1) {
            touchStart.current = null;
            return;
          }
          const touch = event.touches[0];
          touchStart.current = { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          const touch = event.changedTouches[0];
          if (!start || !touch) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          stepDay(dx < 0 ? 1 : -1);
        }}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {nowBanner && (
          <div
            className={`mb-3 flex items-center gap-3 rounded-2xl border px-3.5 py-3 ${
              nowBanner.tone === "live"
                ? "border-primary/40 bg-primary/5"
                : "border-border bg-surface"
            }`}
          >
            <div
              className={`size-9 shrink-0 grid place-items-center rounded-xl ${
                nowBanner.tone === "live"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {nowBanner.tone === "live" ? (
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary-foreground opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-primary-foreground" />
                </span>
              ) : nowBanner.tone === "next" ? (
                <Clock className="size-4" />
              ) : (
                <Check className="size-4" strokeWidth={3} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                {nowBanner.tone === "live"
                  ? "Happening now"
                  : nowBanner.tone === "next"
                    ? "Up next"
                    : "That's a wrap"}
              </div>
              <div className="font-bold text-sm truncate">{nowBanner.title}</div>
              <div className="text-xs text-muted-foreground truncate">{nowBanner.detail}</div>
            </div>
          </div>
        )}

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
                const meets = meetsQuota(standing.pct, quota);
                const cancelled = statusMap.get(c.id) === "cancelled";
                const isLive =
                  isToday &&
                  !cancelled &&
                  nowMin >= timeToMinutes(c.start_time) &&
                  nowMin < timeToMinutes(c.end_time);
                const isNextUp = isToday && !liveClass && !cancelled && nextClass?.id === c.id;
                return (
                  <motion.div
                    key={c.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className={`p-4 bg-surface border rounded-2xl transition-colors ${
                      isLive
                        ? "border-primary/60 ring-1 ring-primary/25 shadow-sm"
                        : "border-border"
                    }`}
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
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="font-bold text-[15px] leading-snug truncate">{c.name}</h3>
                          {isLive && (
                            <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-primary-foreground">
                              <span className="size-1.5 rounded-full bg-primary-foreground animate-pulse" />
                              Now
                            </span>
                          )}
                          {isNextUp && (
                            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-muted-foreground">
                              Next
                            </span>
                          )}
                        </div>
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
                      onSelect={(s) => {
                        haptic(8);
                        setMut.mutate({
                          class_id: c.id,
                          date: iso,
                          status: statusMap.get(c.id) === s ? null : s,
                        });
                      }}
                    />
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      {todaysClasses.length > 0 && (
        <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 px-4 pt-6 pb-3 bg-gradient-to-t from-background via-background/95 to-transparent z-30">
          <div className="max-w-3xl mx-auto grid grid-cols-2 gap-3">
            <button
              disabled={markMut.isPending || markable.length === 0}
              onClick={() => markAll("attended")}
              aria-label="Mark all classes present"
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
              disabled={markMut.isPending || markable.length === 0}
              onClick={() => markAll("missed")}
              aria-label="Mark all classes absent"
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
  onLoadSample,
}: {
  schedule: Schedule | null;
  classes: ClassRow[];
  quotas: CourseQuotas;
  defaultQuota: number;
  onQuotaChange: (course: string, percent: number) => void;
  onSaved: () => void;
  onCancel?: () => void;
  onDeleted?: () => void;
  onLoadSample?: () => void;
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

      {!isEdit && onLoadSample && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center rounded-2xl border border-dashed border-border bg-surface px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">Just testing?</div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Load a sample weekly timetable with 5 dummy classes and some attendance history.
            </p>
          </div>
          <button
            type="button"
            onClick={onLoadSample}
            className="shrink-0 h-11 inline-flex items-center justify-center gap-2 rounded-xl border border-border px-4 text-xs font-bold uppercase tracking-wider hover:bg-muted active:scale-95 transition-transform"
          >
            <GraduationCap className="size-4" /> Load sample timetable
          </button>
        </div>
      )}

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
  mode,
  classes,
  quotas,
  defaultQuota,
  onQuotaChange,
}: {
  mode: Schedule["mode"];
  classes: ClassRow[];
  quotas: CourseQuotas;
  defaultQuota: number;
  onQuotaChange: (course: string, percent: number) => void;
}) {
  const attQ = useQuery({
    queryKey: ["attendance", "all"],
    queryFn: () => getAttendanceForRange({ from: "0001-01-01", to: "9999-12-31" }),
  });
  const [filter, setFilter] = useState<"all" | "risk" | "safe">("all");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const toggleExpanded = (key: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const courses = useMemo(() => {
    type HistoryItem = {
      class_id: string;
      date: string;
      status: LocalAttendance["status"];
      start_time: string;
      room: string | null;
    };
    const classById = new Map(classes.map((c) => [c.id, c]));
    const byCourse = new Map<
      string,
      {
        name: string;
        attended: number;
        missed: number;
        cancelled: number;
        slots: ClassRow[];
        history: HistoryItem[];
      }
    >();

    for (const item of classes) {
      const name = item.name.trim();
      if (!name) continue;
      const key = courseKey(name);
      let entry = byCourse.get(key);
      if (!entry) {
        entry = { name, attended: 0, missed: 0, cancelled: 0, slots: [], history: [] };
        byCourse.set(key, entry);
      }
      entry.slots.push(item);
    }

    for (const record of attQ.data ?? []) {
      const item = classById.get(record.class_id);
      if (!item) continue;
      const entry = byCourse.get(courseKey(item.name));
      if (!entry) continue;
      if (record.status === "attended") entry.attended += 1;
      else if (record.status === "missed") entry.missed += 1;
      else entry.cancelled += 1;
      entry.history.push({
        class_id: record.class_id,
        date: record.date,
        status: record.status,
        start_time: item.start_time,
        room: item.room,
      });
    }

    return [...byCourse.entries()]
      .map(([key, entry]) => {
        const held = entry.attended + entry.missed;
        const pct = held ? (entry.attended / held) * 100 : null;
        const quota = quotas[key] ?? defaultQuota;
        const status: "safe" | "risk" | "unmarked" =
          pct === null ? "unmarked" : meetsQuota(pct, quota) ? "safe" : "risk";
        return {
          key,
          ...entry,
          held,
          pct,
          quota,
          status,
          slots: [...entry.slots].sort(
            (a, b) => a.day_index - b.day_index || a.start_time.localeCompare(b.start_time),
          ),
          history: [...entry.history].sort(
            (a, b) => b.date.localeCompare(a.date) || b.start_time.localeCompare(a.start_time),
          ),
        };
      })
      .sort((a, b) => {
        const order = { risk: 0, unmarked: 1, safe: 2 } as const;
        return order[a.status] - order[b.status] || a.name.localeCompare(b.name);
      });
  }, [classes, attQ.data, quotas, defaultQuota]);

  const onTrack = courses.filter((course) => course.status === "safe").length;
  const atRisk = courses.filter((course) => course.status === "risk").length;
  const unmarked = courses.filter((course) => course.status === "unmarked").length;
  const shown = filter === "all" ? courses : courses.filter((course) => course.status === filter);
  const totalAttended = courses.reduce((sum, course) => sum + course.attended, 0);
  const totalHeld = courses.reduce((sum, course) => sum + course.held, 0);
  const overallPct = totalHeld ? (totalAttended / totalHeld) * 100 : null;
  const filters = [
    { key: "all" as const, label: "All", count: courses.length },
    { key: "risk" as const, label: "At risk", count: atRisk },
    { key: "safe" as const, label: "On track", count: onTrack },
  ];

  return (
    <div>
      <div className="mb-4">
        <div className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
          Attendance overview
        </div>
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Courses</h1>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              Overall attendance
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`font-mono text-4xl font-extrabold leading-none tabular-nums ${
                  overallPct === null ? "text-muted-foreground" : "text-foreground"
                }`}
              >
                {overallPct === null ? "—" : `${Math.floor(overallPct)}%`}
              </span>
              <span className="text-xs text-muted-foreground">
                {courses.length} {courses.length === 1 ? "course" : "courses"}
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {totalHeld === 0
                ? "Mark a class on Today to start your record."
                : `${totalAttended} of ${totalHeld} held classes attended.`}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              Default min
            </div>
            <div className="font-mono text-lg font-extrabold leading-none mt-1.5">
              {defaultQuota}%
            </div>
          </div>
        </div>

        <div className="mt-3 h-2 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${overallPct === null ? 0 : Math.min(100, overallPct)}%` }}
          />
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-border/70 bg-background px-3 py-2">
            <div
              className={`font-mono text-lg font-extrabold leading-none tabular-nums ${
                onTrack > 0 ? "text-attended" : "text-muted-foreground"
              }`}
            >
              {onTrack}
            </div>
            <div className="mt-1 text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
              On track
            </div>
          </div>
          <div className="rounded-xl border border-border/70 bg-background px-3 py-2">
            <div
              className={`font-mono text-lg font-extrabold leading-none tabular-nums ${
                atRisk > 0 ? "text-missed" : "text-muted-foreground"
              }`}
            >
              {atRisk}
            </div>
            <div className="mt-1 text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
              At risk
            </div>
          </div>
          <div className="rounded-xl border border-border/70 bg-background px-3 py-2">
            <div className="font-mono text-lg font-extrabold leading-none tabular-nums text-muted-foreground">
              {unmarked}
            </div>
            <div className="mt-1 text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
              Unmarked
            </div>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label="Filter courses"
        className="mt-5 mb-3 flex gap-2 overflow-x-auto pb-0.5"
      >
        {filters.map((option) => {
          const active = filter === option.key;
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => setFilter(option.key)}
              aria-pressed={active}
              className={`h-10 shrink-0 inline-flex items-center gap-2 rounded-full border px-3.5 text-[11px] font-mono font-bold uppercase tracking-wider transition-colors active:scale-95 ${
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-surface text-muted-foreground hover:bg-muted"
              }`}
            >
              {option.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                  active ? "bg-background/20 text-background" : "bg-muted text-muted-foreground"
                }`}
              >
                {option.count}
              </span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border py-10 px-5 text-center">
          <p className="font-bold text-sm">
            {filter === "risk" ? "No courses at risk" : "Nothing on track yet"}
          </p>
          <p className="mt-1 text-sm text-muted-foreground max-w-[34ch] mx-auto">
            {filter === "risk"
              ? "Every course with marks is meeting its minimum."
              : "Mark classes on Today and courses that meet their minimum show up here."}
          </p>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="mt-4 h-10 inline-flex items-center rounded-xl border border-border px-4 text-xs font-bold uppercase tracking-wider hover:bg-muted active:scale-95 transition-transform"
          >
            Show all courses
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((course, index) => {
            const isOpen = expanded.has(course.key);
            const detailsId = `course-details-${index}`;
            const statusLabel =
              course.status === "safe"
                ? "On track"
                : course.status === "risk"
                  ? "At risk"
                  : "Unmarked";
            const statusChip =
              course.status === "safe"
                ? "bg-attended/10 text-attended"
                : course.status === "risk"
                  ? "bg-missed/10 text-missed"
                  : "bg-muted text-muted-foreground";
            return (
              <div key={course.key} className="rounded-2xl border border-border bg-surface p-4">
                <button
                  type="button"
                  onClick={() => toggleExpanded(course.key)}
                  aria-expanded={isOpen}
                  aria-controls={detailsId}
                  className="w-full text-left rounded-xl active:opacity-80 transition-opacity"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <h3 className="font-bold text-[15px] leading-snug truncate">
                          {course.name}
                        </h3>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider ${statusChip}`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono uppercase text-muted-foreground mt-1 truncate">
                        {course.attended} attended · {course.missed} missed
                        {course.cancelled > 0 ? ` · ${course.cancelled} cancelled` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div
                        className={`font-mono text-2xl font-extrabold leading-none tabular-nums ${
                          course.pct === null
                            ? "text-muted-foreground"
                            : course.status === "safe"
                              ? "text-attended"
                              : "text-missed"
                        }`}
                      >
                        {course.pct === null ? "—" : `${Math.floor(course.pct)}%`}
                      </div>
                      <ChevronDown
                        aria-hidden
                        className={`size-4 text-muted-foreground transition-transform ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </div>
                  </div>
                </button>

                <div className="relative mt-3 h-2 rounded-full bg-muted">
                  {course.pct !== null && (
                    <div
                      className={`absolute inset-y-0 left-0 rounded-full ${
                        course.status === "safe" ? "bg-attended" : "bg-missed"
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

                {isOpen && (
                  <div id={detailsId} className="mt-4 border-t border-border pt-4 space-y-4">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                        Timetable slots
                      </div>
                      <ul className="mt-2 space-y-1.5">
                        {course.slots.map((slot) => (
                          <li key={slot.id} className="flex items-center gap-2 text-sm">
                            <span className="w-11 shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                              {mode === "weekly"
                                ? WEEK_DAYS[slot.day_index % 7]
                                : `Day ${slot.day_index + 1}`}
                            </span>
                            <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                              {slot.start_time.slice(0, 5)}–{slot.end_time.slice(0, 5)}
                            </span>
                            {(slot.room || slot.teacher) && (
                              <span className="min-w-0 truncate text-xs text-muted-foreground">
                                {[slot.room, slot.teacher].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                        Attendance history
                      </div>
                      {course.history.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          Nothing marked for this course yet.
                        </p>
                      ) : (
                        <>
                          <ul className="mt-1 divide-y divide-border/70">
                            {course.history.slice(0, 8).map((record) => {
                              const StatusIcon =
                                record.status === "attended"
                                  ? Check
                                  : record.status === "missed"
                                    ? X
                                    : Minus;
                              const recordLabel =
                                record.status === "attended"
                                  ? "Present"
                                  : record.status === "missed"
                                    ? "Absent"
                                    : "Cancelled";
                              const recordCls =
                                record.status === "attended"
                                  ? "bg-attended/10 text-attended"
                                  : record.status === "missed"
                                    ? "bg-missed/10 text-missed"
                                    : "bg-cancelled/10 text-cancelled";
                              return (
                                <li
                                  key={`${record.class_id}-${record.date}`}
                                  className="flex items-center justify-between gap-3 py-2 first:pt-1.5 last:pb-0"
                                >
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold">
                                      {formatShortDate(record.date)}
                                    </div>
                                    <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground truncate">
                                      {record.start_time.slice(0, 5)}
                                      {record.room ? ` · ${record.room}` : ""}
                                    </div>
                                  </div>
                                  <span
                                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-mono font-bold uppercase tracking-wider ${recordCls}`}
                                  >
                                    <StatusIcon className="size-3" strokeWidth={3} />
                                    {recordLabel}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                          {course.history.length > 8 && (
                            <p className="mt-2 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                              + {course.history.length - 8} older{" "}
                              {course.history.length - 8 === 1 ? "record" : "records"}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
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
  canInstall,
  onInstall,
}: {
  open: boolean;
  onClose: () => void;
  onApplied: () => void;
  defaultStatus: DefaultStatus;
  onDefaultStatusChange: (value: DefaultStatus) => void;
  defaultQuota: number;
  onDefaultQuotaChange: (value: number) => void;
  canInstall: boolean;
  onInstall: () => void;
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

        {canInstall && (
          <div className="mt-6 border-t border-border pt-5">
            <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              Install app
            </div>
            <p className="text-sm text-muted-foreground mt-2">
              Add Presence to your home screen for a full-screen app that opens offline.
            </p>
            <button
              onClick={onInstall}
              className="mt-3 w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-foreground text-background font-extrabold text-sm active:scale-[0.98] transition-transform"
            >
              <Smartphone className="size-4" /> Install Presence
            </button>
          </div>
        )}

        <div className="mt-6 border-t border-border pt-5">
          <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Keyboard and gestures
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-md border border-border bg-background px-1.5 font-mono text-[10px] font-bold text-foreground">
                ←
              </kbd>
              <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-md border border-border bg-background px-1.5 font-mono text-[10px] font-bold text-foreground">
                →
              </kbd>
              Switch day
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-md border border-border bg-background px-1.5 font-mono text-[10px] font-bold text-foreground">
                T
              </kbd>
              Jump to today
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2.5">
            Swipe left or right on Today to step through days. Tapping the Today tab or the Presence
            logo always returns to the current day.
          </p>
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
