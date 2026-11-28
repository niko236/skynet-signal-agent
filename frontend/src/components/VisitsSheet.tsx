import {ChevronRight} from "@gravity-ui/icons";
import {Button, Spinner} from "@heroui/react";
import {Sheet} from "@heroui-pro/react";
import {useEffect, useState} from "react";

import type {VisitListItem, VisitListQuery} from "../api/types";
import {api} from "../api/client";
import {fmtDate, plural} from "../lib/format";
import {DrilldownLink} from "../lib/drilldown";

import {CauseChip, OutcomeChip, ScoreRing} from "./ui";

/** Шторка «от числа к визитам»: список визитов по отбору (GET /api/visits), переход в разбор. */
export function VisitsSheet({query, title, hint, link, onClose}: {query: VisitListQuery | null; title: string; hint?: string; link?: {to: string; label: string}; onClose: () => void}) {
  const [data, setData] = useState<{total: number; visits: VisitListItem[]} | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(query);

  useEffect(() => {
    if (!query) return;
    let alive = true;
    setData(null);
    setError(null);
    api
      .visits({limit: 100, ...query})
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : "Не удалось загрузить визиты"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <Sheet isOpen={!!query} placement="right" onOpenChange={(o) => !o && onClose()}>
      <Sheet.Backdrop>
        <Sheet.Content className="w-full max-w-lg">
          <Sheet.Dialog aria-label={title}>
            <Sheet.Header className="flex flex-col items-start gap-1">
              <Sheet.Heading className="text-lg font-medium">{title}</Sheet.Heading>
              <span className="text-muted text-sm">
                {data ? `${data.total} ${plural(data.total, ["визит", "визита", "визитов"])}` : "Загружаем…"}
                {hint ? ` · ${hint}` : ""}
              </span>
            </Sheet.Header>
            <Sheet.Body className="flex flex-col gap-2">
              {error ? <p className="text-danger text-sm">{error}</p> : null}
              {!data && !error ? (
                <div className="flex justify-center py-10">
                  <Spinner />
                </div>
              ) : null}
              {data?.visits.map((v) => (
                <DrilldownLink
                  key={v.id}
                  className="lift hover:bg-default bg-default/50 flex items-center gap-3 rounded-xl px-3 py-2.5"
                  returnLabel="К списку визитов"
                  to={`/visits/${v.id}`}
                >
                  <ScoreRing pct={v.score_pct} size={36} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-foreground text-sm font-medium">
                        Визит {v.no} · {v.location}
                      </span>
                      <OutcomeChip outcome={v.outcome} />
                    </span>
                    <span className="text-muted text-xs">
                      {fmtDate(v.date)}
                      {v.manager ? ` · ${v.manager.name}` : ""}
                      {v.client_name || v.client_short ? ` · ${v.client_name ?? v.client_short}` : ""}
                    </span>
                    {v.reason_title ? (
                      <span className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-foreground">{v.reason_title}</span>
                        <CauseChip cause={v.cause} short />
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    {v.red_errors ? <span className="text-danger text-xs tabular-nums">{v.red_errors} груб.</span> : null}
                    <ChevronRight className="text-muted size-4" />
                  </span>
                </DrilldownLink>
              ))}
              {data && !data.visits.length ? <p className="text-muted text-sm">Таких визитов нет.</p> : null}
            </Sheet.Body>
            <Sheet.Footer>
              {link ? (
                <DrilldownLink className="link-quiet text-accent mr-auto flex items-center gap-1 text-sm" to={link.to}>
                  {link.label}
                  <ChevronRight aria-hidden className="size-3.5" />
                </DrilldownLink>
              ) : null}
              <Button variant="tertiary" onPress={onClose}>
                Закрыть
              </Button>
            </Sheet.Footer>
          </Sheet.Dialog>
        </Sheet.Content>
      </Sheet.Backdrop>
    </Sheet>
  );
}
