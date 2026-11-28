import type {ReactNode} from "react";

import {Copy} from "@gravity-ui/icons";
import {Button, Card, Tooltip, toast} from "@heroui/react";

import type {Delivery} from "../../api/types";
import {fmtDateTime} from "../../lib/format";

export type Health = "ok" | "off" | "error" | "unknown";

const HEALTH: Record<Health, {label: string; dot: string; text: string}> = {
  ok: {label: "работает", dot: "bg-success", text: "text-success"},
  off: {label: "не настроено", dot: "bg-muted/50", text: "text-muted"},
  error: {label: "ошибка", dot: "bg-danger", text: "text-danger"},
  unknown: {label: "не проверено", dot: "bg-warning", text: "text-warning"},
};

export function StatusDot({health, label}: {health: Health; label?: string}) {
  const h = HEALTH[health];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs ${h.text}`}>
      <span className={`${h.dot} size-2 rounded-full`} />
      {label ?? h.label}
    </span>
  );
}

/** Карточка подключения: название, состояние, пояснение, содержимое и действия снизу. */
export function IntegrationCard({
  title,
  health,
  healthLabel,
  icon,
  hint,
  children,
  actions,
  className = "",
}: {
  title: string;
  health: Health;
  healthLabel?: string;
  icon?: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={`rounded-2xl p-5 ${className}`}>
      <div className="flex h-full flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {icon ? <span className="bg-default/70 text-foreground flex size-9 shrink-0 items-center justify-center rounded-xl">{icon}</span> : null}
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-foreground text-sm font-medium">{title}</span>
              {hint ? <span className="text-muted text-xs leading-snug">{hint}</span> : null}
            </div>
          </div>
          <StatusDot health={health} label={healthLabel} />
        </div>
        {children ? <div className="flex flex-col gap-2.5 text-sm">{children}</div> : null}
        {actions ? <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">{actions}</div> : null}
      </div>
    </Card>
  );
}

/** Строка «подпись — значение» внутри карточки. */
export function Row({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-3">
      <span className="text-muted text-xs">{label}</span>
      <span className="text-foreground min-w-0 break-words text-sm">{children}</span>
    </div>
  );
}

export function CopyButton({text, label = "Скопировать"}: {text: string; label?: string}) {
  return (
    <Tooltip delay={200}>
      <Tooltip.Trigger>
        <Button
          size="sm"
          variant="secondary"
          onPress={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast.success("Скопировано");
            } catch {
              toast.danger("Браузер не дал скопировать — выделите текст вручную");
            }
          }}
        >
          <Copy className="size-4" />
          {label}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>Скопировать в буфер обмена</Tooltip.Content>
    </Tooltip>
  );
}

const EVENT: Record<string, string> = {
  "shift.ready": "выезд разобран",
  "recording.failed": "ошибка записи",
  "memo.created": "памятка",
};

export function LastDelivery({d}: {d: Delivery | null | undefined}) {
  if (!d) return <span className="text-muted text-xs">Отправок ещё не было</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      <span className="text-muted">Последняя отправка:</span>
      <span className="text-foreground tabular-nums">{fmtDateTime(d.at)}</span>
      <span className="text-muted">· {EVENT[d.event] ?? d.event}</span>
      <span className={d.ok ? "text-success" : "text-danger"}>· {d.ok ? "доставлено" : d.error ?? `ответ ${d.status ?? "—"}`}</span>
    </span>
  );
}

export function Group({title, hint, children, cols = "md:grid-cols-2 xl:grid-cols-3"}: {title: string; hint?: string; children: ReactNode; cols?: string}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-foreground text-base font-medium">{title}</h2>
        {hint ? <p className="text-muted text-xs">{hint}</p> : null}
      </div>
      <div className={`grid gap-3 ${cols}`}>{children}</div>
    </section>
  );
}
