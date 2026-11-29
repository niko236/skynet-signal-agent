import {CircleCheckFill} from "@gravity-ui/icons";
import {Card, Chip, ListBox, Select, toast} from "@heroui/react";
import {useState} from "react";

import {api} from "../../api/client";

import type {VisitDetail} from "../../api/types";
import {plural} from "../../lib/format";
import {CauseChip, OutcomeChip, Quote, TimeLink, useRules} from "../ui";

import {Field, ScoreRing, TONE_TEXT, pctTone} from "./parts";

const CAUSE_HINT: Record<string, string> = {
  seller: "Ответ был в прайсе или условиях, но не прозвучал либо прозвучал неверно.",
  mixed: "Часть причины — в условиях, часть — в том, как говорил продавец.",
  external: "Ответа у компании не было: продавец здесь ни при чём.",
  unknown: "Разговора не хватило, чтобы понять, чья это причина.",
};

export function VisitSummary({v, reds, onChanged}: {v: VisitDetail; reds: number; onChanged?: () => void}) {
  const r = v.refusal;
  const refusalFinding = r?.finding_id != null ? v.findings.find((f) => f.id === r.finding_id) : undefined;
  const m = v.metrics;
  const noData = !!v.insufficient_data;
  const share = noData ? null : m.manager_talk_share;

  return (
    <section className="flex flex-col gap-4">
      {/* Исход и договорённости */}
      <Card className="rounded-2xl p-4 sm:p-6">
        <Card.Content className="flex flex-col gap-5 p-0">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <OutcomeChip outcome={v.outcome} />
              <Chip size="sm" variant="soft">
                {v.contact_left ? "контакт оставил" : "контакт не оставил"}
              </Chip>
              {reds ? (
                <Chip color="danger" size="sm" variant="soft">
                  {reds} {plural(reds, ["ошибка могла", "ошибки могли", "ошибок могли"])} стоить продажи
                </Chip>
              ) : null}
              {v.price_before_needs ? (
                <Chip color="warning" size="sm" variant="soft">
                  цена прозвучала до вопросов о нуждах
                </Chip>
              ) : null}
              {noData ? (
                <Chip size="sm" variant="soft">
                  недостаточно данных для выводов
                </Chip>
              ) : null}
            </div>
            <p className="text-foreground text-xl font-medium leading-snug tracking-tight">{v.summary.headline}</p>
          </div>
          <dl className="grid gap-3 @md:grid-cols-2">
            <Field label="О чём договорились">{v.summary.agreed || "Недостаточно данных"}</Field>
            <Field label="Следующий шаг">{v.summary.next_step ?? "Не назначен"}</Field>
            <Field label="Кто приходил">
              {[v.client_name, v.summary.client_profile || v.client_short].filter(Boolean).join(". ") || "Недостаточно данных"}
            </Field>
            <Field label="Режим проживания">
              {v.summary.seasonal == null ? "Недостаточно данных" : v.summary.seasonal ? "Только в сезон" : "Круглый год"}
            </Field>
          </dl>
          {v.verifier_comment ? (
            <p className="text-muted border-separator border-t pt-4 text-xs leading-relaxed">
              <span className="text-foreground">Проверяющий агент: </span>
              {v.verifier_comment}
            </p>
          ) : null}
        </Card.Content>
      </Card>

      <div className="grid gap-4 @2xl:grid-cols-[minmax(0,1fr)_16.5rem]">
        <Card className="min-w-0 rounded-2xl p-4 sm:p-6">
          <Card.Content className="flex flex-col gap-2.5 p-0">
            {r ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted text-xs">Причина отказа</span>
                  <CauseChip cause={r.cause} />
                  {(r as {by_manager?: boolean}).by_manager ? <Chip size="sm" variant="soft">выбрана руководителем</Chip> : null}
                  <ReasonPicker current={r.reason_code ?? null} overridden={!!(r as {by_manager?: boolean}).by_manager} visitId={v.id} onChanged={onChanged} />
                </div>
                <h2 className="text-foreground text-base font-medium leading-snug">{r.reason_title}</h2>
                <p className="text-muted text-xs leading-relaxed">{CAUSE_HINT[r.cause]}</p>
                {r.explanation ? <p className="text-foreground text-sm leading-relaxed">{r.explanation}</p> : null}
                {refusalFinding?.quote ? (
                  <div className="mt-1">
                    <Quote meta="так сказал посетитель" quote={refusalFinding.quote} segIdx={refusalFinding.segment_idx} sec={refusalFinding.start_sec} />
                  </div>
                ) : null}
              </>
            ) : (
              <NoRefusal v={v} />
            )}
          </Card.Content>
        </Card>

        <Card className="min-w-0 rounded-2xl p-4 sm:p-6">
          <Card.Content className="flex flex-col gap-5 p-0">
            <div className="flex items-center gap-3">
              <ScoreRing pct={v.score_pct} />
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground text-sm font-medium">Чек-лист</span>
                <span className="text-muted text-xs leading-snug">
                  {v.score_pct == null ? "не оценивался" : "выполнен от максимума"}
                </span>
                {v.score_pct != null ? (
                  <span className={`text-xs ${TONE_TEXT[pctTone(v.score_pct)]}`}>
                    норма — от 80 %
                  </span>
                ) : null}
                {v.outcome === "application" && v.score_pct != null && v.score_pct < 80 ? (
                  <span className="text-muted text-xs leading-snug">заявка есть, но разговор прошёл мимо регламента</span>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-muted text-xs">Кто больше говорил</span>
              <div aria-hidden className="bg-default flex h-2.5 gap-0.5 overflow-hidden rounded-full">
                {share != null ? (
                  <>
                    <span className="bg-accent sv-grow h-full" style={{width: `${share}%`}} />
                    <span className="bg-foreground/35 sv-grow h-full flex-1" style={{animationDelay: "120ms"}} />
                  </>
                ) : null}
              </div>
              <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs tabular-nums">
                <span className="text-foreground">менеджер {share == null ? "—" : `${share}%`}</span>
                <span className="text-muted">посетитель {share == null ? "—" : `${100 - share}%`}</span>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-4">
              <SmallMetric label="самый длинный монолог" unit="сек" value={noData ? null : m.longest_monologue_sec} />
            </dl>
          </Card.Content>
        </Card>
      </div>
    </section>
  );
}

function SmallMetric({label, value, unit}: {label: string; value: number | null; unit: string}) {
  return (
    <div className="flex flex-col gap-1">
      <dd className="text-foreground text-2xl font-medium leading-none tabular-nums tracking-tight">
        {value == null ? "—" : value}
        {value != null && unit ? <span className="text-muted ml-1 text-sm">{unit}</span> : null}
      </dd>
      <dt className="text-muted text-xs leading-snug">{label}</dt>
    </div>
  );
}

/** Отказа нет: вместо пустоты — короткий итог разбора по четырём строкам. */
function NoRefusal({v}: {v: VisitDetail}) {
  const live = v.findings.filter((f) => f.review !== "rejected");
  const errList = live.filter((f) => f.kind === "error");
  const errors = errList.length;
  const hasRed = errList.some((f) => f.severity === "red");
  const questions = live.filter((f) => f.kind === "question") as (VisitDetail["findings"][number] & {answered?: string | null})[];
  const fullAnswers = questions.filter((q) => q.answered === "full").length;
  const practices = live.filter((f) => f.kind === "practice").length;
  const prices = v.price_check.length;
  const priceOk = v.price_check.filter((p) => p.status === "match").length;
  const app = v.outcome === "application";

  const rows: {ok: boolean; text: string; dot?: string; links?: typeof errList}[] = [
    {ok: errors === 0, text: errors ? `${errors} ${plural(errors, ["отступление", "отступления", "отступлений"])} от регламента` : "Нарушений регламента нет", dot: errors ? (hasRed ? "bg-danger" : "bg-warning") : undefined, links: errList.slice(0, 4)},
    {ok: fullAnswers === questions.length, text: questions.length ? `На ${fullAnswers} из ${questions.length} ${plural(questions.length, ["вопроса", "вопросов", "вопросов"])} посетителя — полный ответ` : "Посетитель вопросов не задавал"},
    {ok: practices > 0, text: practices ? `${practices} ${plural(practices, ["удачный приём", "удачных приёма", "удачных приёмов"])} — можно взять в памятку` : "Удачных приёмов разбор не отметил"},
    {ok: priceOk === prices, text: prices ? `${priceOk} из ${prices} ${plural(prices, ["суммы", "сумм", "сумм"])} совпали с прайсом` : "Сумм менеджер не называл"},
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <CircleCheckFill className={`mt-0.5 size-5 shrink-0 ${app ? "text-success" : "text-muted"}`} />
        <div className="flex flex-col gap-1">
          <p className="text-foreground text-base font-medium">{app ? "Отказа нет — оформлена заявка" : "Причина отказа не определена"}</p>
          <p className="text-muted text-xs leading-relaxed">
            {app ? "Коротко о том, как прошёл разговор:" : "Разговор слишком короткий или неразборчивый, чтобы назвать причину."}
          </p>
        </div>
      </div>
      {app ? (
        <ul className="flex flex-col gap-2.5 pl-8">
          {rows.map((r) => (
            <li key={r.text} className="flex items-start gap-2.5 text-sm">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${r.dot ?? (r.ok ? "bg-success" : "bg-warning")}`} />
              <span className="text-foreground leading-snug">
                {r.text}
                {r.links?.length ? (
                  <span className="ml-1 inline-flex flex-wrap gap-0.5 align-baseline">
                    {r.links.map((f) => (
                      <TimeLink key={f.id} sec={f.start_sec} segIdx={f.segment_idx} />
                    ))}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}


/** Руководитель не согласен с причиной — выбирает свою из списка регламента; «чья причина» пересчитывается по той же таблице. */
function ReasonPicker({visitId, current, overridden, onChanged}: {visitId: number; current: string | null; overridden: boolean; onChanged?: () => void}) {
  const rules = useRules();
  const [busy, setBusy] = useState(false);
  const reasons: {code: string; title: string}[] = rules?.regulation.refusal_reasons ?? [];
  if (!reasons.length) return null;
  const pick = async (code: string | null) => {
    setBusy(true);
    try {
      await api.setVisitReason(visitId, code);
      toast.success(code ? "Причина изменена, сводка пересчитана" : "Возвращена причина разбора");
      onChanged?.();
    } catch (e) {
      toast.danger("Не удалось изменить причину", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };
  return (
    <Select
      aria-label="Изменить причину отказа"
      className="ml-auto w-60"
      isDisabled={busy}
      placeholder="Изменить причину"
      selectedKey={null}
      onSelectionChange={(k) => k != null && pick(String(k) === "__reset" ? null : String(k))}
    >
      <Select.Trigger>
        <Select.Value>{() => "Изменить причину"}</Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {[
            ...reasons
              .filter((x) => x.code !== current)
              .map((x) => (
                <ListBox.Item key={x.code} id={x.code} textValue={x.title}>
                  {x.title}
                </ListBox.Item>
              )),
            ...(overridden
              ? [
                  <ListBox.Item key="__reset" id="__reset" textValue="Вернуть причину разбора">
                    Вернуть причину разбора
                  </ListBox.Item>,
                ]
              : []),
          ]}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
