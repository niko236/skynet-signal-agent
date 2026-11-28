import {ChevronRight} from "@gravity-ui/icons";
import {useMemo, useState} from "react";

import type {Overview} from "../../api/types";
import {plural} from "../../lib/format";
import {REFUSAL_WHEEL_LIMIT, RefusalWheel} from "../RefusalWheel";
import "../overview/analytics.css";

type Reasons = NonNullable<Overview["reasons"]>;

/** Причины отказов за период: колесо (оформление Вити) и тот же список по частоте. Числа — подсчёт сервера. */
export function ReasonsWheel({rows, total, onOpen}: {rows: Reasons; total: number; onOpen: (code: string, title: string) => void}) {
  const [active, setActive] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const reasons = useMemo(() => rows.map(({reason_code, title, count}) => ({code: reason_code, title, count})), [rows]);
  const selected = rows.find((r) => r.reason_code === (hovered ?? active));
  const known = rows.reduce((sum, r) => sum + r.count, 0);
  return (
    <section aria-label="Причины отказов" className="overview-analytics">
      <div className="reasons-layout">
        <div className="analytics-card analytics-neutral reason-card">
          <h2>Причины отказов</h2>
          {rows.length > 1 ? (
            <>
              <RefusalWheel activeCode={active} className="overview-wheel" reasons={reasons} onHover={setHovered} onSelect={setActive} />
              <p className="wheel-detail">{selected ? `${selected.title} · ${selected.count}` : `${total} ${plural(total, ["отказ", "отказа", "отказов"])}`}</p>
            </>
          ) : rows.length === 1 ? (
            <div className="my-auto py-4">
              <strong className="analytics-number">{rows[0].count}</strong>
              <p className="mt-2">{rows[0].title}</p>
            </div>
          ) : (
            <p className="art-empty">{total ? "Причины пока не определены" : "Отказов нет: все визиты закончились заявкой"}</p>
          )}
          {rows.length > REFUSAL_WHEEL_LIMIT ? <small>На колесе {REFUSAL_WHEEL_LIMIT} самых частых причин</small> : null}
        </div>
        <div className="analytics-card analytics-neutral reason-list-card">
          <h2>По частоте</h2>
          <div className="reason-list">
            {rows.map((r) => (
              <button
                key={r.reason_code}
                className="analysis-list-row"
                data-active={selected?.reason_code === r.reason_code || undefined}
                type="button"
                onClick={() => onOpen(r.reason_code, r.title)}
                onMouseEnter={() => setHovered(r.reason_code)}
                onMouseLeave={() => setHovered(null)}
              >
                <span>{r.title}</span>
                <b>{r.count}</b>
                <ChevronRight aria-hidden className="text-muted size-3.5" />
              </button>
            ))}
            {known < total ? (
              <div className="analysis-list-row">
                <i className="legend-dot bg-tone-unknown" />
                <span>Причина не определена</span>
                <b>{total - known}</b>
              </div>
            ) : null}
            {!total ? <p className="text-muted text-sm">За этот период отказов нет.</p> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
