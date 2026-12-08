"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Clock, Loader2, Lock, Radar, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/dashboard/skeleton";
import { ContactAvatar } from "@/components/inbox/contact-avatar";
import { AttendanceReports } from "@/components/copilot/attendance-reports";
import type { RiskItem } from "@/lib/radar/load";
import type { RiskBucket } from "@/lib/radar/risk";

const BUCKETS: { value: RiskBucket; label: string; hint: string; badge: string }[] = [
  { value: "critico", label: "Crítico", hint: "Parado há 72h ou mais", badge: "border-red-500/40 bg-red-500/10 text-red-500" },
  { value: "em_risco", label: "Em risco", hint: "Parado há 24h ou mais", badge: "border-amber-500/40 bg-amber-500/10 text-amber-500" },
  { value: "em_voo", label: "Em voo", hint: "Retorno já agendado", badge: "border-sky-500/40 bg-sky-500/10 text-sky-500" },
];

type Waiting = "all" | "us" | "them";
const WAITING: { value: Waiting; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "us", label: "Esperando nossa resposta" },
  { value: "them", label: "Cliente não respondeu" },
];
const PERIODS = [7, 30, 90];
const STEP = 50;

const chip = (active: boolean) =>
  cn(
    "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
    active
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-card text-muted-foreground hover:text-foreground",
  );

export function RiskRadar() {
  const [items, setItems] = useState<RiskItem[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [waiting, setWaiting] = useState<Waiting>("all");
  const [bucket, setBucket] = useState<RiskBucket | null>(null);
  const [shown, setShown] = useState(STEP);
  const [claiming, setClaiming] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/radar/risk?days=${days}`);
      const body = await res.json().catch(() => ({}));
      if (res.status === 403 && body.code === "plan_upgrade_required") {
        setLocked(true);
        return;
      }
      if (!res.ok) {
        setError(body.error ?? "Não foi possível carregar o radar.");
        return;
      }
      setError(null);
      setItems(body.items ?? []);
      setTruncated(Boolean(body.truncated));
    } catch {
      setError("Não foi possível carregar o radar.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the request resolves
    void load();
  }, [load]);

  const refresh = () => {
    setLoading(true);
    void load();
  };

  // Same takeover the inbox uses: pauses the AI and assigns the thread.
  const claim = async (id: string) => {
    setClaiming(id);
    try {
      const res = await fetch(`/api/ai/autoreply/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: true, assign_to_me: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? "Não foi possível assumir a conversa.");
        return;
      }
      toast.success("Você assumiu a conversa.");
      await load();
    } catch {
      toast.error("Não foi possível assumir a conversa.");
    } finally {
      setClaiming(null);
    }
  };

  if (locked) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-border bg-card p-8 text-center">
        <Lock className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold text-foreground">Radar de risco</h1>
        <p className="mt-1 text-sm text-muted-foreground">O radar faz parte do plano Pro.</p>
      </div>
    );
  }

  const byWaiting = items.filter((i) => waiting === "all" || i.waiting_us === (waiting === "us"));
  const list = byWaiting.filter((i) => !bucket || i.risk === bucket);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Radar className="h-5 w-5 text-primary" />
            Radar de risco
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Conversas abertas que esfriaram. Só entram contatos que já escreveram para você.
          </p>
        </div>
        <Button variant="outline" onClick={refresh} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : <RotateCcw />}
          Atualizar
        </Button>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        {BUCKETS.map((b) => (
          <button
            key={b.value}
            type="button"
            onClick={() => {
              setBucket(bucket === b.value ? null : b.value);
              setShown(STEP);
            }}
            aria-pressed={bucket === b.value}
            className={cn(
              "rounded-xl border bg-card p-4 text-left transition-colors",
              bucket === b.value ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/50",
            )}
          >
            <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", b.badge)}>{b.label}</span>
            <p className="mt-2 text-2xl font-bold tabular-nums text-foreground">
              {loading ? "…" : byWaiting.filter((i) => i.risk === b.value).length}
            </p>
            <p className="text-xs text-muted-foreground">{b.hint}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {WAITING.map((w) => (
            <button
              key={w.value}
              type="button"
              onClick={() => {
                setWaiting(w.value);
                setShown(STEP);
              }}
              aria-pressed={waiting === w.value}
              className={chip(waiting === w.value)}
            >
              {w.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Paradas nos últimos</span>
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                if (p === days) return;
                setLoading(true);
                setDays(p);
                setShown(STEP);
              }}
              aria-pressed={days === p}
              className={chip(days === p)}
            >
              {p} dias
            </button>
          ))}
        </div>
      </div>

      <AttendanceReports />

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">{error}</div>
      )}
      {truncated && (
        <p className="text-xs text-muted-foreground">Há conversas demais no período; as mais antigas ficaram de fora.</p>
      )}

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        !error && (
          <div className="rounded-xl border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
            Nenhuma conversa em risco com estes filtros.
          </div>
        )
      ) : (
        <>
          <ul className="space-y-2">
            {list.slice(0, shown).map((item) => (
              <Row key={item.conversation_id} item={item} claiming={claiming} onClaim={claim} />
            ))}
          </ul>
          {list.length > shown && (
            <div className="text-center">
              <Button variant="ghost" onClick={() => setShown(shown + STEP)}>
                Mostrar mais ({list.length - shown})
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Row({
  item,
  claiming,
  onClaim,
}: {
  item: RiskItem;
  claiming: string | null;
  onClaim: (id: string) => void;
}) {
  const bucket = BUCKETS.find((b) => b.value === item.risk)!;
  const quiet = formatDistanceToNowStrict(new Date(item.last_message_at), { locale: ptBR });

  return (
    <li className="flex flex-wrap items-start gap-3 rounded-xl border border-border bg-card p-4">
      <ContactAvatar name={item.contact_name} url={item.avatar_url} className="h-10 w-10" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-foreground">{item.contact_name}</h3>
          <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-medium", bucket.badge)}>
            {bucket.label}
          </span>
          {item.stage && (
            <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
              {item.stage}
            </span>
          )}
        </div>
        {item.preview && <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{item.preview}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> parado há {quiet}
          </span>
          <span className={cn(item.waiting_us && "font-medium text-foreground")}>
            {item.waiting_us ? "Esperando nossa resposta" : "Cliente não respondeu"}
          </span>
          <span>
            {item.owner
              ? item.owner.kind === "ai"
                ? `Agente: ${item.owner.name}`
                : `Com ${item.owner.name}`
              : "Sem dono"}
          </span>
          {item.next_return_at ? (
            <span className="inline-flex items-center gap-1 text-sky-500">
              <CalendarClock className="h-3.5 w-3.5" /> retorno em{" "}
              {formatDistanceToNowStrict(new Date(item.next_return_at), { locale: ptBR })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-500">
              <AlertTriangle className="h-3.5 w-3.5" /> sem próximo passo
            </span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {item.owner?.kind !== "user" && (
          <Button
            variant="outline"
            size="sm"
            disabled={claiming !== null}
            onClick={() => onClaim(item.conversation_id)}
          >
            {claiming === item.conversation_id && <Loader2 className="animate-spin" />}
            Assumir
          </Button>
        )}
        <Link href={`/inbox?c=${item.conversation_id}`} className={buttonVariants({ size: "sm" })}>
          Abrir conversa
        </Link>
      </div>
    </li>
  );
}
