import {ChevronRight, Plus} from "@gravity-ui/icons";
import {Button, Card} from "@heroui/react";
import {buttonVariants} from "@heroui/styles";
import {useState} from "react";

import type {ManagerRow} from "../api/types";
import {api} from "../api/client";
import {AddManagerModal} from "../components/ShiftForm";
import {BigNumber, EmptyBlock, ErrorState, Initials, LoadingState, PageContainer, PageHeader, SmallStat} from "../components/ui";
import {initials as initialsOf, plural} from "../lib/format";
import {DrilldownLink} from "../lib/drilldown";
import {useApi} from "../lib/useApi";

/** Оставлено для совместимости: инициалы теперь в lib/format.ts. */
export const initials = initialsOf;

export function ManagersPage() {
  const {data, error, loading, reload} = useApi(() => api.managers());
  const [adding, setAdding] = useState(false);

  if (loading && !data) return <PageContainer wide><LoadingState /></PageContainer>;
  if (error || !data) return <PageContainer wide><ErrorState message={error ?? "Нет данных"} onRetry={reload} /></PageContainer>;

  const withVisits = data.filter((m) => m.visits > 0);
  // Без рейтинга: по числу визитов, затем по имени.
  const sorted = [...withVisits].sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, "ru"));
  const rest = data.filter((m) => m.visits === 0);

  return (
    <PageContainer wide>
      <PageHeader
        actions={
          <Button onPress={() => setAdding(true)}>
            <Plus className="size-4" />
            Добавить менеджера
          </Button>
        }
        title="Менеджеры"
      />

      {data.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[...sorted, ...rest].map((m) => (
            <ManagerCard key={m.id} m={m} />
          ))}
        </div>
      ) : (
        <EmptyBlock description="Нажмите «Добавить менеджера»." title="Менеджеров пока нет" />
      )}

      <AddManagerModal isOpen={adding} onAdded={() => reload()} onClose={() => setAdding(false)} />
    </PageContainer>
  );
}

function ManagerCard({m}: {m: ManagerRow}) {
  const refusals = Math.max(0, m.visits - m.applications);
  const stats = [
    {label: "Визиты", value: m.visits},
    {label: "Заявки", value: m.applications, tone: m.applications ? "success" : undefined},
    {label: "Соответствие чек-листу", value: m.avg_score_pct ?? "—", suffix: m.avg_score_pct != null ? "%" : undefined},
  ] as const;

  return (
    <Card className="min-w-0 gap-3 rounded-2xl p-4">
      <Card.Header className="min-w-0 flex-row items-center gap-3">
        <Initials name={m.name} size={40} />
        <Card.Title className="min-w-0 text-base font-semibold leading-snug">{m.name}</Card.Title>
      </Card.Header>

      <Card.Content className="gap-3.5">
        {m.visits ? (
          <>
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <BigNumber size={44} suffix="%" value={m.conversion_pct} />
                <span className="text-muted text-[13px]">конверсия</span>
              </div>
              <span className="text-muted text-[13px] tabular-nums">
                {m.applications} {plural(m.applications, ["заявка", "заявки", "заявок"])} из {m.visits} {plural(m.visits, ["визита", "визитов", "визитов"])}
              </span>
              <span className="text-muted text-[13px] tabular-nums">
                по вине продавца{" "}
                <span className={m.lost_seller ? "text-danger font-medium" : "text-foreground font-medium"}>{m.lost_seller ?? 0}</span> из {refusals}{" "}
                {plural(refusals, ["отказа", "отказов", "отказов"])}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {stats.map((stat) => (
                <div key={stat.label} className="bg-default/55 min-w-0 rounded-xl px-2.5 py-2">
                  <SmallStat {...stat} />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-muted text-xs">Частая ошибка</span>
              <span className="text-foreground line-clamp-2 text-sm">{m.top_error ?? "не найдено"}</span>
            </div>
          </>
        ) : (
          <p className="text-muted text-sm">Визитов пока нет — карточка заполнится после первого разбора.</p>
        )}
      </Card.Content>

      <Card.Footer>
        <DrilldownLink
          aria-label={`Открыть карточку — ${m.name}`}
          className={buttonVariants({size: "md", variant: "tertiary", className: "max-md:min-h-11"})}
          to={`/managers/${m.id}`}
        >
          Открыть карточку
          <ChevronRight aria-hidden className="size-4" />
        </DrilldownLink>
      </Card.Footer>
    </Card>
  );
}
