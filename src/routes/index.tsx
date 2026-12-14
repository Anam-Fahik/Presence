import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  CalendarCheck2,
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
  Database,
  Download,
  Upload,
  X,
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
  type ExportPayload,
  type ImportMode,
} from "@/lib/local-store";
import { applyThemeColor } from "@/lib/pwa";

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

type ClassRow = LocalClass;
type Schedule = LocalSchedule;

function todayISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayIndexFor(schedule: Schedule, date: Date): number {
  if (schedule.mode === "weekly") {
    return (date.getDay() + 6) % 7;
  }
  const start = new Date(schedule.start_date + "T00:00:00");
  const diffDays = Math.floor((date.getTime() - start.getTime()) / 86400000);
  const cycle = schedule.cycle_days ?? 6;
  const idx = ((diffDays % cycle) + cycle) % cycle;
  return idx;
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

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) qc.invalidateQueries();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [qc]);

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
      <div className="min-h-screen grid place-items-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const active = scheduleQ.data;
  const hasSchedule = Boolean(active?.schedule);
  const showEditor = !hasSchedule || editing;

  return (
    <div className="min-h-dvh bg-background text-foreground font-sans pb-[calc(8rem+env(safe-area-inset-bottom))]">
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
          <TodayView
            schedule={active.schedule}
            classes={active.classes}
            onEdit={() => setEditing(true)}
          />
        ) : null}
      </main>

      <DataSheet
        open={dataOpen}
        onClose={() => setDataOpen(false)}
        onApplied={() => qc.invalidateQueries()}
      />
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
      <div className="max-w-3xl mx-auto pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] h-14 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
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
              className="size-10 grid place-items-center rounded-full hover:bg-muted transition-colors"
            >
              <Pencil className="size-4" />
            </button>
          )}
          <button
            onClick={onOpenData}
            aria-label="Data and backups"
            className="size-10 grid place-items-center rounded-full hover:bg-muted transition-colors"
          >
            <Database className="size-4" />
          </button>
          <button
            onClick={onToggleDark}
            aria-label="Toggle dark mode"
            className="size-10 grid place-items-center rounded-full hover:bg-muted transition-colors"
          >
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </div>
    </nav>
  );
}

function TodayView({
  schedule,
  classes,
  onEdit,
}: {
  schedule: Schedule;
  classes: ClassRow[];
  onEdit: () => void;
}) {
  const qc = useQueryClient();
  const [date, setDate] = useState(new Date());
  const iso = todayISO(date);
  const dIdx = dayIndexFor(schedule, date);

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

  const statusMap = useMemo(() => {
    const m = new Map<string, "attended" | "missed" | "cancelled">();
    (attQ.data ?? []).forEach((r) => m.set(r.class_id, r.status));
    return m;
  }, [attQ.data]);

  const setMut = useMutation({
    mutationFn: async (input: Parameters<typeof setAttendance>[0]) => setAttendance(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance", iso] }),
  });

  const markMut = useMutation({
    mutationFn: async (input: Parameters<typeof markAllForDay>[0]) => markAllForDay(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance", iso] });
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

  const attended = todaysClasses.filter((c) => statusMap.get(c.id) === "attended").length;
  const total = todaysClasses.length;
  const pct = total ? Math.round((attended / total) * 100) : 0;

  return (
    <>
      <div className="flex items-end justify-between mb-6">
        <div className="min-w-0">
          <div className="text-xs font-mono text-muted-foreground uppercase tracking-widest">
            {schedule.mode === "weekly" ? "Weekly" : "Rotating"} · {label}
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight truncate">{dateNice}</h1>
        </div>
        <div className="text-right shrink-0 ml-2">
          <div className="text-2xl font-extrabold text-primary">{pct}%</div>
          <div className="text-[10px] font-mono text-muted-foreground uppercase">today</div>
        </div>
      </div>

      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => setDate(new Date(date.getTime() - 86400000))}
          className="size-10 grid place-items-center rounded-full border border-border hover:bg-muted"
          aria-label="Previous day"
        >
          <ChevronLeft className="size-4" />
        </button>
        <button
          onClick={() => setDate(new Date())}
          className="px-5 py-2.5 rounded-lg text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground hover:bg-muted"
        >
          Today
        </button>
        <button
          onClick={() => setDate(new Date(date.getTime() + 86400000))}
          className="size-10 grid place-items-center rounded-full border border-border hover:bg-muted"
          aria-label="Next day"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      {todaysClasses.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl py-16 text-center">
          <p className="font-semibold">No classes on this day</p>
          <p className="text-sm text-muted-foreground mt-1">Enjoy the break.</p>
          <button
            onClick={onEdit}
            className="mt-6 px-2 py-2 text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
          >
            <Settings2 className="size-3" /> Edit schedule
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {todaysClasses.map((c) => (
              <motion.div
                key={c.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="p-4 bg-surface border border-border rounded-xl"
              >
                <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:flex sm:items-center sm:justify-between gap-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 shrink-0 font-mono text-[11px] font-bold text-muted-foreground w-14 leading-tight">
                      {c.start_time.slice(0, 5)}
                      <br />
                      <span className="text-muted-foreground/60">{c.end_time.slice(0, 5)}</span>
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold truncate">{c.name}</h3>
                      {(c.room || c.teacher) && (
                        <p className="text-xs font-mono text-muted-foreground uppercase truncate">
                          {[c.room, c.teacher].filter(Boolean).join(" • ")}
                        </p>
                      )}
                    </div>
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
            ))}
          </AnimatePresence>
        </div>
      )}

      {todaysClasses.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-background via-background/95 to-transparent z-30">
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
              className="py-4 bg-foreground text-background rounded-xl active:scale-[0.98] transition-transform shadow-lg font-extrabold text-sm"
            >
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] opacity-60">
                Mark all
              </div>
              PRESENT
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
              className="py-4 bg-surface border border-border text-foreground rounded-xl active:scale-[0.98] transition-transform shadow-lg font-extrabold text-sm"
            >
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] opacity-40">
                Mark all
              </div>
              ABSENT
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
  const items: { key: "attended" | "missed" | "cancelled"; label: string }[] = [
    { key: "attended", label: "Attended" },
    { key: "missed", label: "Missed" },
    { key: "cancelled", label: "Cancelled" },
  ];
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {items.map((i) => {
        const active = status === i.key;
        const activeCls =
          i.key === "attended"
            ? "border-attended bg-attended/10 text-attended ring-2 ring-attended/20"
            : i.key === "missed"
              ? "border-missed bg-missed/10 text-missed ring-2 ring-missed/20"
              : "border-cancelled bg-cancelled/10 text-cancelled ring-2 ring-cancelled/20";
        return (
          <button
            key={i.key}
            onClick={() => onSelect(i.key)}
            className={`py-2.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border transition-colors ${
              active ? activeCls : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {i.label}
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
  onSaved,
  onCancel,
  onDeleted,
}: {
  schedule: Schedule | null;
  classes: ClassRow[];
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
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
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
              className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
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
                  className="size-10 shrink-0 grid place-items-center rounded-lg hover:bg-muted text-muted-foreground"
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
                  {items.map(({ draft: c, index: i }) => (
                    <div
                      key={c.key}
                      className="bg-background border border-border rounded-lg p-3 grid gap-2 sm:grid-cols-4"
                    >
                      <input
                        aria-label="Class name"
                        className="sm:col-span-2 rounded-lg border border-input bg-background px-3 py-2 text-sm"
                        placeholder="Class name"
                        value={c.name}
                        onChange={(e) => updateDraft(i, { name: e.target.value })}
                      />
                      <input
                        aria-label="Room"
                        className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
                        placeholder="Room"
                        value={c.room}
                        onChange={(e) => updateDraft(i, { room: e.target.value })}
                      />
                      <input
                        aria-label="Teacher"
                        className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
                        placeholder="Teacher"
                        value={c.teacher}
                        onChange={(e) => updateDraft(i, { teacher: e.target.value })}
                      />
                      <select
                        aria-label="Day"
                        className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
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
                        className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
                        value={c.start_time}
                        onChange={(e) => updateDraft(i, { start_time: e.target.value })}
                      />
                      <input
                        aria-label="End time"
                        type="time"
                        className="rounded-lg border border-input bg-background px-3 py-2 text-sm"
                        value={c.end_time}
                        onChange={(e) => updateDraft(i, { end_time: e.target.value })}
                      />
                      <div className="flex gap-1">
                        <button
                          onClick={() => duplicateDraft(i)}
                          className="size-10 grid place-items-center rounded-lg hover:bg-muted text-muted-foreground"
                          aria-label="Duplicate class"
                          title="Duplicate class"
                        >
                          <Copy className="size-4" />
                        </button>
                        <button
                          onClick={() => removeDraft(i)}
                          className="size-10 grid place-items-center rounded-lg hover:bg-muted text-muted-foreground"
                          aria-label="Remove class"
                          title="Remove class"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-8 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
        {onCancel && (
          <button
            onClick={onCancel}
            className="rounded-xl border border-border px-6 py-3 font-semibold text-sm hover:bg-muted"
          >
            Cancel
          </button>
        )}
        <button
          onClick={save}
          disabled={drafts.length === 0}
          className="rounded-xl bg-foreground text-background px-6 py-3 font-extrabold text-sm disabled:opacity-40"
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
                className="rounded-xl bg-missed px-4 py-2.5 font-bold text-xs uppercase tracking-wider text-white"
              >
                Yes, delete everything
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl border border-border px-4 py-2.5 font-semibold text-xs uppercase tracking-wider hover:bg-muted"
              >
                Keep it
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="mt-3 inline-flex items-center gap-2 rounded-xl border border-missed/40 px-4 py-2.5 font-bold text-xs uppercase tracking-wider text-missed hover:bg-missed/10"
            >
              <Trash2 className="size-3.5" /> Delete schedule
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function DataSheet({
  open,
  onClose,
  onApplied,
}: {
  open: boolean;
  onClose: () => void;
  onApplied: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ExportPayload | null>(null);

  useEffect(() => {
    if (!open) setPending(null);
  }, [open]);

  if (!open) return null;

  const backup = () => {
    const payload = exportState();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `presence-${payload.exported_at.slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("Backup downloaded");
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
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
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        onClick={(event) => event.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-surface border border-border rounded-t-2xl sm:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
              Your data
            </div>
            <h2 className="text-xl font-extrabold tracking-tight mt-1">Backup and restore</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="size-8 grid place-items-center rounded-full hover:bg-muted text-muted-foreground shrink-0"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="text-sm text-muted-foreground mt-3">
          Everything stays in this browser. Download a backup before clearing site data or moving to
          another device.
        </p>

        <div className="mt-5 space-y-2">
          <button
            onClick={backup}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-foreground text-background font-extrabold text-sm"
          >
            <Download className="size-4" /> Export backup
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-border font-semibold text-sm hover:bg-muted"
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
                className="py-2.5 rounded-lg bg-foreground text-background font-bold text-xs uppercase tracking-wider"
              >
                Merge
              </button>
              <button
                onClick={() => apply("replace")}
                className="py-2.5 rounded-lg border border-border font-bold text-xs uppercase tracking-wider hover:bg-muted"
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
