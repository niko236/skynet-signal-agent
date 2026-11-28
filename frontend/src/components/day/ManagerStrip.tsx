import type {PeriodManager} from "../../api/types";
import {plural} from "../../lib/format";
import {Initials} from "../ui";

/**
 * Лента карточек менеджеров за период (или «Кто работал» на выезде). Без рейтинга и «лучшего»:
 * только числа. Нажатие открывает визиты менеджера.
 */
export function ManagerStrip({title, rows, onOpen, showPlaces = true}: {
  title: string;
  rows: PeriodManager[];
  onOpen: (m: PeriodManager) => void;
  showPlaces?: boolean;
}) {
  if (!rows.length) return null;
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <h2 className="text-foreground text-lg font-medium tracking-tight">{title}</h2>
      <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
        {rows.map((m) => (
          <ManagerDayCard key={m.id} m={m} showPlaces={showPlaces} onOpen={() => onOpen(m)} />
        ))}
      </div>
    </section>
  );
}

function ManagerDayCard({m, showPlaces, onOpen}: {m: PeriodManager; showPlaces: boolean; onOpen: () => void}) {
  const places = [...new Set((m.shifts ?? []).map((s) => s.location))];
  const refusals = Math.max(0, m.visits - m.applications);
  const nums = [
    {label: "Визитов", value: m.visits},
    {label: "Заявок", value: m.applications},
    {label: "Подумать", value: m.thinking},
    {label: "Не подошли", value: m.not_fit},
  ];
  return (
    <button
      className="bg-surface hover:bg-surface-secondary flex w-[340px] shrink-0 snap-start cursor-pointer flex-col gap-4 rounded-3xl p-5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50"
      type="button"
      onClick={onOpen}
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <Initials name={m.name} size={28} />
          <span className="text-foreground truncate text-base font-medium">{m.name}</span>
        </span>
        {showPlaces ? <span className="text-muted truncate text-sm">{places.length ? places.join(", ") : " "}</span> : null}
      </span>
      <span className="flex justify-between gap-3">
        {nums.map((n) => (
          <span key={n.label} className="flex min-w-0 flex-col gap-1">
            <span className="text-foreground text-2xl font-semibold leading-none tabular-nums">{n.value}</span>
            <span className="text-muted whitespace-nowrap text-xs">{n.label}</span>
          </span>
        ))}
      </span>
      <span className="border-separator flex flex-col gap-1.5 border-t pt-3 text-sm">
        <Line label="Соответствие чек-листу" value={m.checklist_pct == null ? "—" : `${m.checklist_pct} %`} />
        <Line label="Грубых ошибок" value={String(m.red_errors)} />
        <Line
          label="Отказов по вине продавца"
          value={`${m.lost_seller} из ${refusals}`}
          tone={m.lost_seller ? "text-danger" : undefined}
        />
      </span>
      <span className="text-muted -mt-1 text-xs">
        Открыть {m.visits} {plural(m.visits, ["визит", "визита", "визитов"])}
      </span>
    </button>
  );
}

function Line({label, value, tone}: {label: string; value: string; tone?: string}) {
  return (
    <span className="flex items-baseline justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className={`font-semibold tabular-nums ${tone ?? "text-foreground"}`}>{value}</span>
    </span>
  );
}
