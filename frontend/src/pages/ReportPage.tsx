import {ArrowDownToSquare, ArrowLeft, ArrowsRotateRight, Copy} from "@gravity-ui/icons";
import {Button, Chip, toast} from "@heroui/react";
import {Link, useSearchParams} from "react-router-dom";

import type {DayReport, ReportExample} from "../api/types";
import {api} from "../api/client";
import {fmtDate, fmtTime, plural} from "../lib/format";
import {useApi} from "../lib/useApi";
import {isIsoDate} from "../lib/period";
import "./report.css";

const OUTCOME_WORD: Record<string, string> = {application: "заявка", thinking: "ушёл подумать", not_fit: "не подошли условия"};

function periodTitle(from: string, to: string) {
  if (from === to) return `Итоги дня · ${fmtDate(from)}`;
  return `Итоги периода · ${fmtDate(from)} — ${fmtDate(to)}`;
}

/** Итоги дня (смены) для руководителя — по тексту задачи 06. Отдельная страница, чтобы печатать и сохранять в PDF. */
export function ReportPage() {
  const [params] = useSearchParams();
  const from = isIsoDate(params.get("from")) ? params.get("from")! : "";
  const to = isIsoDate(params.get("to")) ? params.get("to")! : from;
  const managerId = params.get("manager") ? Number(params.get("manager")) : undefined;
  const place = params.get("snt") || undefined;
  const res = useApi(() => api.dayReport({from, to, manager_id: managerId, q: place}), [from, to, managerId ?? "", place ?? ""]);
  const back = `/?${new URLSearchParams(Object.fromEntries([...params.entries()].filter(([k]) => ["p", "d", "manager", "snt"].includes(k))))}`;

  if (!from) return <div className="report-page"><p>Не указан период.</p></div>;
  const d = res.data;

  const regenerate = async () => {
    try {
      const fresh = await api.dayReport({from, to, manager_id: managerId, q: place, refresh: "1"});
      res.setData(() => fresh);
      toast.success("Рекомендации собраны заново");
    } catch (e) {
      toast.danger("Не удалось", {description: e instanceof Error ? e.message : undefined});
    }
  };
  const copy = async () => {
    if (!d) return;
    try {
      await navigator.clipboard.writeText(asText(d));
      toast.success("Текст итогов скопирован");
    } catch {
      toast.danger("Не удалось скопировать");
    }
  };

  return (
    <div className="report-page">
      <div className="report-toolbar no-print">
        <Link className="report-back" to={back}>
          <ArrowLeft className="size-4" /> К дашборду
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="tertiary" onPress={copy} isDisabled={!d}>
            <Copy className="size-4" /> Скопировать текстом
          </Button>
          <Button size="sm" onPress={() => window.print()} isDisabled={!d}>
            <ArrowDownToSquare className="size-4" /> Скачать PDF
          </Button>
        </div>
      </div>

      {!d ? (
        <p className="report-muted">{res.error ? `Не удалось собрать итоги: ${res.error}` : "Собираем итоги…"}</p>
      ) : (
        <article className="report-sheet">
          <header className="report-head">
            <p className="report-eyebrow">SkyNet · мобильный офис · сводка для руководителя</p>
            <h1>{periodTitle(d.head.from, d.head.to)}</h1>
            <p className="report-muted">
              {d.head.places.join(", ") || "выездов нет"}
              {place ? " · отбор по СНТ" : ""}
              {managerId ? " · один менеджер" : ""}
            </p>
          </header>

          <section className="report-numbers">
            <Num label="Визитов" value={d.head.visits} />
            <Num label="Заявок" value={d.head.applications} sub={`конверсия ${d.head.conversion_pct} %`} tone="good" />
            <Num label="Ушли подумать" value={d.head.thinking} sub={`оставили контакт: ${d.head.thinking_contact}`} tone="warn" />
            <Num label="Не подошли условия" value={d.head.not_fit} />
            <Num label="Отказов по вине продавца" value={d.head.lost_seller} sub={`из ${d.head.refusals} отказов`} tone="bad" />
          </section>
          {d.head.conclusion ? <p className="report-conclusion">{d.head.conclusion}</p> : null}

          <section className="report-block report-recs">
            <div className="report-block-head">
              <h2>Рекомендации команде на следующую смену</h2>
              <Button className="no-print" size="sm" variant="ghost" onPress={regenerate}>
                <ArrowsRotateRight className="size-4" /> Собрать заново
              </Button>
            </div>
            {d.recommendations.items.length ? (
              <ol>
                {d.recommendations.items.map((r, i) => (
                  <li key={i}>{r.text}</li>
                ))}
              </ol>
            ) : (
              <p className="report-muted">Рекомендаций нет: за период нет отказов с ошибками продавца.</p>
            )}
            <p className="report-note">
              {d.recommendations.source === "model"
                ? "Текст рекомендаций написал агент только из фактов этой сводки."
                : d.recommendations.source === "rules"
                  ? "Агент недоступен — показаны готовые «как надо» из разобранных разговоров."
                  : null}
            </p>
          </section>

          <section className="report-block">
            <h2>Повторяющиеся причины отказов</h2>
            {d.reasons.length ? (
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Причина</th>
                    <th className="num">Отказов</th>
                    <th className="num">Продавец / условия</th>
                    <th>Что сказал посетитель</th>
                  </tr>
                </thead>
                <tbody>
                  {d.reasons.map((r) => (
                    <tr key={r.code}>
                      <td className="strong">{r.title}</td>
                      <td className="num">{r.count}</td>
                      <td className="num">
                        <span className={r.seller ? "bad" : ""}>{r.seller}</span> / {r.external}
                      </td>
                      <td>{r.examples.map((e, i) => <Quote key={i} e={e} />)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="report-muted">Отказов нет.</p>
            )}
          </section>

          <section className="report-block">
            <h2>Где разговор сломался</h2>
            {d.broken.length ? (
              <div className="report-cards">
                {d.broken.map((b) => (
                  <div key={b.code} className="report-card">
                    <p className="strong">
                      {b.title} <span className="report-muted">· {b.count} {plural(b.count, ["разговор", "разговора", "разговоров"])}</span>
                    </p>
                    {b.examples.map((e, i) => (
                      <div key={i} className="report-pair">
                        <Quote e={e} />
                        {e.fix ? <p className="report-fix">Как надо: {e.fix}</p> : null}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <p className="report-muted">Отказов по вине продавца нет.</p>
            )}
          </section>

          <section className="report-block">
            <h2>Удачные приёмы лучших менеджеров</h2>
            {d.practices.length ? (
              <ul className="report-list">
                {d.practices.map((p, i) => (
                  <li key={i}>
                    <span className="strong">{p.title}</span> <span className="report-muted">· {p.manager}, {OUTCOME_WORD[p.outcome ?? ""] ?? ""}</span>
                    <Quote e={p} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="report-muted">За период нет приёмов, после которых визит закончился заявкой или контактом.</p>
            )}
          </section>

          <section className="report-block">
            <h2>Вопросы жителей без полного ответа</h2>
            {d.unanswered.length ? (
              <ul className="report-list">
                {d.unanswered.map((u, i) => (
                  <li key={i}>
                    <span className="strong">{u.title}</span> <span className="report-muted">· без полного ответа {u.unanswered} из {u.visits} {plural(u.visits, ["визита", "визитов", "визитов"])}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="report-muted">На все вопросы ответили.</p>
            )}
          </section>

          <section className="report-block">
            <h2>Менеджеры</h2>
            <table className="report-table">
              <thead>
                <tr>
                  <th>Менеджер</th>
                  <th>СНТ</th>
                  <th className="num">Визитов</th>
                  <th className="num">Заявок</th>
                  <th className="num">Конверсия</th>
                  <th className="num">По вине продавца</th>
                  <th className="num">Чек-лист</th>
                </tr>
              </thead>
              <tbody>
                {d.managers.map((m) => (
                  <tr key={m.id}>
                    <td className="strong">
                      {m.name} {m.best ? <Chip size="sm" color="success" variant="soft">выше среднего</Chip> : null}
                    </td>
                    <td>{m.places.join(", ")}</td>
                    <td className="num">{m.visits}</td>
                    <td className="num">{m.applications}</td>
                    <td className="num">{m.conversion_pct} %</td>
                    <td className="num">{m.lost_seller}</td>
                    <td className="num">{m.checklist_pct != null ? `${m.checklist_pct} %` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="report-block report-rules">
            <h2>Как собрана сводка</h2>
            <ul>
              {d.rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </section>
        </article>
      )}
    </div>
  );
}

function Num({label, value, sub, tone}: {label: string; value: number; sub?: string; tone?: "good" | "warn" | "bad"}) {
  return (
    <div className="report-num">
      <span className="report-muted">{label}</span>
      <strong className={tone ?? ""}>{value}</strong>
      {sub ? <span className="report-muted small">{sub}</span> : null}
    </div>
  );
}

function Quote({e}: {e: ReportExample}) {
  const q = new URLSearchParams();
  if (e.start_sec != null) q.set("t", String(e.start_sec));
  if (e.segment_idx != null) q.set("seg", String(e.segment_idx));
  return (
    <Link className="report-quote" to={`/visits/${e.visit_id}${q.size ? `?${q}` : ""}`}>
      «{e.quote}»
      <span className="report-muted small">
        {" "}
        — {e.location}, визит {e.visit_no}, {e.manager}
        {e.start_sec != null ? `, ${fmtTime(e.start_sec)}` : ""}
      </span>
    </Link>
  );
}

function asText(d: DayReport) {
  const h = d.head;
  const lines = [
    periodTitle(h.from, h.to),
    h.places.join(", "),
    "",
    `Визитов ${h.visits}, заявок ${h.applications} (конверсия ${h.conversion_pct} %), ушли подумать ${h.thinking} (контакт оставили ${h.thinking_contact}), не подошли условия ${h.not_fit}. Отказов по вине продавца ${h.lost_seller} из ${h.refusals}.`,
    "",
    "Рекомендации на следующую смену:",
    ...d.recommendations.items.map((r, i) => `${i + 1}. ${r.text}`),
    "",
    "Повторяющиеся причины отказов:",
    ...d.reasons.map((r) => `— ${r.title}: ${r.count} (продавец ${r.seller}, условия ${r.external})`),
    "",
    "Где разговор сломался:",
    ...d.broken.map((b) => `— ${b.title}: ${b.count}. ${b.examples[0] ? `«${b.examples[0].quote}»` : ""}${b.examples[0]?.fix ? ` Как надо: ${b.examples[0].fix}` : ""}`),
  ];
  return lines.join("\n");
}
