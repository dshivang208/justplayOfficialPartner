import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, Download, Loader2, Pencil, Plus, Trophy, Users, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabaseClient";
import { OwnerOnlyGuard } from "@/components/partner/OwnerOnlyGuard";
import { Button } from "@/components/partner/Button";
import { Modal } from "@/components/partner/Modal";
import { TextInput } from "@/components/partner/FormFields";

export const Route = createFileRoute("/dashboard/events")({
  head: () => ({ meta: [{ title: "Events | Sporyn Partner" }] }),
  component: () => (
    <OwnerOnlyGuard>
      <EventsPage />
    </OwnerOnlyGuard>
  ),
});

type EventRow = {
  id: string;
  title: string;
  description: string | null;
  date: string;
  time_label: string | null;
  sport: string;
  kind: string;
  format: string | null;
  entry_fee: number;
  fee_unit: string | null;
  participant_limit: number;
  participant_count: number;
  team_size: number | null;
  registration_deadline: string | null;
  prizes: string | null;
  rules: string | null;
  image_url: string | null;
  contact_phone: string | null;
  status: "published" | "cancelled";
  confirmed_count: number;
  revenue: number;
  editable: boolean;
};

type Reg = { id: string; name: string | null; phone: string | null; status: string; amount_paid: number | null; registered_at: string };

// Friendly type -> (kind, format) the database understands.
const TYPES = [
  { id: "Tournament", label: "Tournament", kind: "Tournament", format: "Knockout" },
  { id: "League", label: "League", kind: "Tournament", format: "League" },
  { id: "Class", label: "Class / Coaching", kind: "Coaching Camp", format: "Class" },
  { id: "Camp", label: "Camp", kind: "Coaching Camp", format: "Camp" },
  { id: "Meetup", label: "Meetup / Open play", kind: "Meetup", format: "Meetup" },
] as const;

const FORMATS = ["Knockout", "League", "Round robin", "Open play", "Class", "Camp", "Meetup"];

const ERRORS: Record<string, string> = {
  NOT_ALLOWED: "Only the venue owner can do this.",
  TITLE_REQUIRED: "Please enter a title (min 3 characters).",
  TITLE_TOO_LONG: "Title is too long (max 120 characters).",
  DESCRIPTION_TOO_LONG: "Description is too long (max 3000 characters).",
  DATE_MUST_BE_FUTURE: "Event date must be today or later.",
  SPORT_REQUIRED: "Please enter the sport.",
  INVALID_ENTRY_FEE: "Entry fee must be between ₹0 and ₹50,000.",
  INVALID_PARTICIPANT_LIMIT: "Participant limit must be between 2 and 2000.",
  INVALID_TEAM_SIZE: "Team size must be between 1 and 20.",
  DEADLINE_AFTER_EVENT: "Registration deadline can't be after the event date.",
  FEE_LOCKED_AFTER_REGISTRATIONS: "Entry fee and team size can't change once players have registered.",
  LIMIT_BELOW_REGISTERED: "Participant limit can't be lower than the number already registered.",
  EVENT_HAS_PAID_REGISTRATIONS:
    "This event has paid registrations. Please contact Sporyn support to cancel it and refund players.",
  EVENT_NOT_FOUND: "Event not found.",
};

function errMsg(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  for (const k of Object.keys(ERRORS)) if (m.includes(k)) return ERRORS[k]!;
  return m;
}

const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

type Form = {
  title: string; description: string; type: string; format: string; sport: string; date: string;
  time_label: string; entry_fee: string; fee_unit: string; limit: string; team_size: string;
  deadline: string; prizes: string; rules: string; image_url: string; phone: string;
};
const EMPTY: Form = {
  title: "", description: "", type: "Tournament", format: "Knockout", sport: "", date: "", time_label: "",
  entry_fee: "0", fee_unit: "", limit: "16", team_size: "1", deadline: "", prizes: "", rules: "",
  image_url: "", phone: "",
};

function EventsPage() {
  const { partner } = useAuth();
  const venueId = partner?.venueId;
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [editing, setEditing] = useState<EventRow | "new" | null>(null);
  const [regsFor, setRegsFor] = useState<EventRow | null>(null);
  const [cancelFor, setCancelFor] = useState<EventRow | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    const { data, error } = await supabase.rpc("partner_list_events", { p_venue_id: venueId });
    if (error) setToast(errMsg(error));
    else setEvents((data as EventRow[]) ?? []);
    setLoading(false);
  }, [venueId]);

  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const t = today();
    return events.filter((e) =>
      tab === "cancelled" ? e.status === "cancelled"
      : tab === "upcoming" ? e.status === "published" && e.date >= t
      : e.status === "published" && e.date < t);
  }, [events, tab]);

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-foreground sm:text-[28px]">Events</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Run tournaments, leagues, classes and meetups at {partner?.venueName ?? "your venue"}.
          </p>
        </div>
        <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New event</Button>
      </div>

      <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3.5 text-sm text-foreground">
        <b>Where players see your event:</b> it goes live instantly on the Sporyn <b>Events</b> page and on
        your <b>venue page</b> ("Upcoming events here"). Players register and pay online; you can see them
        under Registrations.
      </div>

      <div className="mt-5 flex gap-2">
        {(["upcoming", "past", "cancelled"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize ${tab === t ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>
            {t}
          </button>
        ))}
      </div>

      {toast && (
        <div className="mt-4 flex items-center justify-between rounded-xl bg-secondary px-4 py-2.5 text-sm">
          <span>{toast}</span>
          <button className="text-muted-foreground" onClick={() => setToast(null)}>✕</button>
        </div>
      )}

      <div className="mt-5 space-y-3">
        {loading ? (
          <div className="flex min-h-[20vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : shown.length === 0 ? (
          <div className="surface-card rounded-2xl p-8 text-center text-sm text-muted-foreground">
            <Trophy className="mx-auto mb-2 h-7 w-7" />
            No {tab} events{tab === "upcoming" ? " — create your first one." : "."}
          </div>
        ) : shown.map((e) => (
          <div key={e.id} className="surface-card rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-base font-semibold text-foreground">{e.title}</h3>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold">{e.format ?? e.kind}</span>
                  {e.status === "cancelled" && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">Cancelled</span>}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{fmtDate(e.date)}{e.time_label ? ` · ${e.time_label}` : ""}</span>
                  <span>{e.sport}</span>
                  <span>{e.entry_fee > 0 ? `₹${e.entry_fee} ${e.fee_unit ?? ""}` : "Free"}</span>
                </p>
              </div>
              <div className="text-right text-sm">
                <div className="inline-flex items-center gap-1 font-semibold"><Users className="h-4 w-4" />{e.confirmed_count}/{e.participant_limit}</div>
                <div className="text-xs text-muted-foreground">Collected ₹{e.revenue}</div>
              </div>
            </div>
            {e.status === "published" && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="surface" onClick={() => setRegsFor(e)}><Users className="h-4 w-4" /> Registrations</Button>
                {e.editable && e.date >= today() && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(e)}><Pencil className="h-4 w-4" /> Edit</Button>
                )}
                {e.editable && e.date >= today() && (
                  <Button size="sm" variant="ghost" onClick={() => setCancelFor(e)}><XCircle className="h-4 w-4" /> Cancel</Button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {editing && venueId && (
        <EventFormModal venueId={venueId} event={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setToast("Event saved."); void load(); }} />
      )}
      {regsFor && <RegsModal event={regsFor} onClose={() => setRegsFor(null)} />}
      {cancelFor && (
        <CancelModal event={cancelFor} onClose={() => setCancelFor(null)}
          onDone={() => { setCancelFor(null); setToast("Event cancelled."); void load(); }} />
      )}
    </div>
  );
}

function EventFormModal({ venueId, event, onClose, onSaved }: {
  venueId: string; event: EventRow | null; onClose: () => void; onSaved: () => void;
}) {
  const locked = !!event && event.confirmed_count > 0;
  const [f, setF] = useState<Form>(() => event ? {
    title: event.title, description: event.description ?? "",
    type: TYPES.find((t) => t.kind === event.kind && t.format === event.format)?.id ?? TYPES.find((t) => t.kind === event.kind)?.id ?? "Tournament",
    format: event.format ?? "Knockout", sport: event.sport, date: event.date, time_label: event.time_label ?? "",
    entry_fee: String(event.entry_fee), fee_unit: event.fee_unit ?? "", limit: String(event.participant_limit),
    team_size: String(event.team_size ?? 1), deadline: event.registration_deadline ?? "", prizes: event.prizes ?? "",
    rules: event.rules ?? "", image_url: event.image_url ?? "", phone: event.contact_phone ?? "",
  } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Form, v: string) => setF((p) => ({ ...p, [k]: v }));

  const pickType = (id: string) => {
    const t = TYPES.find((x) => x.id === id)!;
    setF((p) => ({ ...p, type: id, format: t.format }));
  };

  const submit = async () => {
    setSaving(true); setError(null);
    const t = TYPES.find((x) => x.id === f.type)!;
    const common = {
      p_title: f.title, p_description: f.description || null, p_date: f.date, p_time_label: f.time_label || null,
      p_sport: f.sport, p_kind: t.kind, p_format: f.format, p_entry_fee: Number(f.entry_fee || 0),
      p_fee_unit: f.fee_unit || null, p_participant_limit: Number(f.limit || 0), p_team_size: Number(f.team_size || 1),
      p_registration_deadline: f.deadline || null, p_prizes: f.prizes || null, p_rules: f.rules || null,
      p_image_url: f.image_url || null, p_contact_phone: f.phone || null,
    };
    const { error: err } = event
      ? await supabase.rpc("partner_update_event", { p_event_id: event.id, ...common })
      : await supabase.rpc("partner_create_event", { p_venue_id: venueId, ...common });
    setSaving(false);
    if (err) setError(errMsg(err)); else onSaved();
  };

  const area = "w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-primary";
  return (
    <Modal open onClose={onClose} width="lg" title={event ? "Edit event" : "New event"}
      description="Goes live on Sporyn Events and your venue page as soon as you save.">
      <div className="space-y-4">
        <TextInput label="Title" value={f.title} maxLength={120} onChange={(e) => set("title", e.target.value)} placeholder="Sunday Box Cricket Cup" />
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Type</span>
            <select className={area} value={f.type} onChange={(e) => pickType(e.target.value)}>
              {TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Format</span>
            <select className={area} value={f.format} onChange={(e) => set("format", e.target.value)}>
              {FORMATS.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Sport" value={f.sport} onChange={(e) => set("sport", e.target.value)} placeholder="Cricket" />
          <TextInput label="Date" type="date" min={today()} value={f.date} onChange={(e) => set("date", e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Time" value={f.time_label} onChange={(e) => set("time_label", e.target.value)} placeholder="9:00 AM – 5:00 PM" />
          <TextInput label="Registration closes" type="date" max={f.date || undefined} value={f.deadline} onChange={(e) => set("deadline", e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Entry fee (₹)" type="number" min={0} disabled={locked} value={f.entry_fee} onChange={(e) => set("entry_fee", e.target.value)} />
          <TextInput label="Fee label" value={f.fee_unit} onChange={(e) => set("fee_unit", e.target.value)} placeholder="per team / per player" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Max participants / teams" type="number" min={2} value={f.limit} onChange={(e) => set("limit", e.target.value)} />
          <TextInput label="Players per team" type="number" min={1} disabled={locked} value={f.team_size} onChange={(e) => set("team_size", e.target.value)} />
        </div>
        {locked && <p className="text-xs text-muted-foreground">Fee and team size are locked because players have registered.</p>}
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Description</span>
          <textarea className={area} rows={3} maxLength={3000} value={f.description} onChange={(e) => set("description", e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Prizes</span>
          <textarea className={area} rows={2} value={f.prizes} onChange={(e) => set("prizes", e.target.value)} placeholder="Winner ₹10,000 · Runner-up ₹5,000" />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Rules</span>
          <textarea className={area} rows={3} value={f.rules} onChange={(e) => set("rules", e.target.value)} />
        </label>
        <TextInput label="Cover image URL (optional)" value={f.image_url} onChange={(e) => set("image_url", e.target.value)} />
        <TextInput label="Contact phone (optional)" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button onClick={() => void submit()} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{event ? "Save changes" : "Publish event"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function RegsModal({ event, onClose }: { event: EventRow; onClose: () => void }) {
  const [rows, setRows] = useState<Reg[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void supabase.rpc("partner_event_registrations", { p_event_id: event.id }).then(({ data, error: err }) => {
      if (err) setError(errMsg(err)); else setRows((data as Reg[]) ?? []);
    });
  }, [event.id]);

  const exportCsv = () => {
    if (!rows) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["Name,Phone,Status,Paid,Registered at", ...rows.map((r) =>
      [r.name, r.phone, r.status, r.amount_paid ?? 0, r.registered_at].map(esc).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${event.title.replace(/\W+/g, "-")}-registrations.csv`;
    a.click();
  };

  return (
    <Modal open onClose={onClose} width="lg" title={`Registrations · ${event.title}`}>
      {error ? <p className="text-sm text-destructive">{error}</p>
        : !rows ? <Loader2 className="h-5 w-5 animate-spin" />
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">No registrations yet.</p>
        : (
          <>
            <div className="divide-y divide-border rounded-xl border border-border">
              {rows.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <div>
                    <div className="font-semibold">{r.name ?? "Player"}</div>
                    <div className="text-xs text-muted-foreground">{r.phone ?? "—"}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold capitalize">{r.status}</div>
                    <div className="text-xs text-muted-foreground">₹{r.amount_paid ?? 0}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4" /> Export CSV</Button>
            </div>
          </>
        )}
    </Modal>
  );
}

function CancelModal({ event, onClose, onDone }: { event: EventRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc("partner_cancel_event", { p_event_id: event.id, p_reason: reason || null });
    setBusy(false);
    if (err) setError(errMsg(err)); else onDone();
  };
  return (
    <Modal open onClose={onClose} width="sm" title="Cancel this event?"
      description="It will be removed from Sporyn Events and your venue page.">
      <TextInput label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <p className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Keep event</Button>
        <Button variant="destructive" onClick={() => void go()} disabled={busy}>Cancel event</Button>
      </div>
    </Modal>
  );
}
