import {ArrowRight, CircleCheckFill, CircleInfo} from "@gravity-ui/icons";
import {Card, Chip, ScrollShadow} from "@heroui/react";
import {Timeline} from "@heroui-pro/react";
import {DrilldownLink} from "../lib/drilldown";

import type {QualityShift} from "../api/types";
import {api, getQuality} from "../api/client";
import {ResponsiveRows, RowCard, RowCards, RowMetrics} from "../components/ResponsiveRows";
import {BigNumber, ErrorState, LoadingState, PageContainer, PageHeader} from "../components/ui";
import {plural} from "../lib/format";
import {useApi} from "../lib/useApi";

import "../components/visit/visit.css";

const STEPS: {title: string; what: string; cuts: string; tone: "default" | "success"}[] = [
  {title: "Расшифровка", what: "Звук смены превращается в текст с ролями и временем каждой реплики.", cuts: "Неразборчивые реплики помечаются, по ним выводов не делается.", tone: "default"},
  {title: "Нарезка на визиты", what: "Запись всей смены делится на отдельные разговоры с посетителями.", cuts: "Паузы и разговоры между собой не попадают в разбор.", tone: "default"},
  {title: "Аналитик", what: "Первая модель отмечает, какие элементы пунктов чек-листа прозвучали, находит ошибки, вопросы и причину отказа — к каждому выводу дословная цитата.", cuts: "Вывод без цитаты не принимается.", tone: "default"},
  {title: "Проверяющий на другой модели", what: "Вторая модель другого разработчика перечитывает разговор и соглашается, уточняет или снимает каждый вывод.", cuts: "Снятые выводы не показываются и не идут в сводки.", tone: "default"},
  {title: "Проверка цитат кодом", what: "Программа сверяет, что цитата действительно есть в расшифровке этого визита.", cuts: "Выдуманные или чужие цитаты отбрасываются.", tone: "success"},
  {title: "Баллы и «чья причина» — кодом", what: "Балл пункта считает формула: доля прозвучавших элементов × 5. Чья причина отказа — по таблице регламента: есть ли ответ в прайсе и была ли ошибка, из-за которой он не прозвучал.", cuts: "Оценок «на глаз»: модель не ставит баллы и не решает, кто виноват.", tone: "success"},
  {title: "Сверка сумм с прайсом кодом", what: "Каждая сумма, названная менеджером, сравнивается с прайсом SkyNet со ссылкой и датой просмотра.", cuts: "Ошибка в цене ловится без модели, расхождение — отдельным замечанием.", tone: "success"},
];

const LIMITS = [
  {title: "Тихая запись", text: "Если микрофон далеко, расшифровка теряет реплики. Страница записи предупреждает, когда уровень звука почти нулевой."},
  {title: "Трое и больше говорящих", text: "Роли определяются как «менеджер» и «посетитель». Если у стола несколько человек, их реплики сливаются в одного посетителя."},
  {title: "Регламент версии 0", text: "Скрипта консультации у заказчика нет. Чек-лист составлен нами по тексту кейса и заменяется загрузкой файла на странице «Регламент»."},
  {title: "Учебные данные", text: "Точность измерена на 32 придуманных визитах с заложенной правдой. Цены в них — настоящие, с сайта SkyNet. На живых записях точность нужно перемерить в пилоте."},
];

/** «Точность разбора»: на чём основан ответ и что делает система, если данных мало или случилась ошибка. */
export function TrustPage() {
  const q = useApi(() => getQuality());
  const sample = useApi(() => api.visit(33).catch(() => null));

  if (q.error || !q.data) {
    return (
      <PageContainer wide>
        <PageHeader title="Точность разбора" />
        {q.loading && !q.data ? <LoadingState rows={4} /> : <ErrorState message={q.error ?? "Нет данных"} onRetry={q.reload} />}
      </PageContainer>
    );
  }

  const d = q.data;
  const s = d.summary;
  const sx = (s ?? {}) as {cause_model_accuracy_pct?: number | null; cause_table_accuracy_pct?: number | null};
  const insufficientExample = sample.data?.insufficient_data ? sample.data : null;

  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-8 px-5 pb-14 pt-5">
      <PageHeader title="Точность разбора" />

      {/* Измерено */}
      {d.available && s ? (
        <section aria-label="Результаты проверки точности" className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="визитов нашла нарезка" sub={`из ${s.visits_truth} заложенных`} tone="success" value={s.visits_matched} />
            <Metric label="итог визита совпал" sub={`заявок найдено ${s.applications_found} из ${s.applications_truth}`} suffix="%" tone={toneOf(s.outcome_accuracy_pct)} value={s.outcome_accuracy_pct} />
            <Metric
              label="чья причина отказа совпала"
              sub={sx.cause_model_accuracy_pct != null ? `по таблице правил — ${sx.cause_table_accuracy_pct ?? s.cause_accuracy_pct}%, если бы решала модель — ${sx.cause_model_accuracy_pct}%` : `сама причина — ${s.reason_accuracy_pct ?? "—"}%`}
              suffix="%"
              tone={toneOf(s.cause_accuracy_pct)}
              value={s.cause_accuracy_pct}
            />
            <Metric label="заложенных ошибок найдено" sub="по коду ошибки из регламента" suffix="%" tone={toneOf(s.error_recall_pct)} value={s.error_recall_pct} />
          </div>
          {s.extra_errors > 0 ? (
            <aside aria-labelledby="trust-extra-findings" className="bg-warning-soft text-foreground flex items-start gap-3 rounded-2xl px-4 py-3 sm:px-5 sm:py-4">
              <CircleInfo aria-hidden className="text-warning-soft-foreground mt-0.5 size-4 shrink-0" />
              <div className="flex flex-col gap-1">
                <h2 id="trust-extra-findings" className="text-sm font-semibold leading-snug">
                  <span className="tabular-nums">{s.extra_errors}</span>{"\u00a0"}
                  {plural(s.extra_errors, ["замечание", "замечания", "замечаний"])} сверх учебной разметки
                </h2>
                <p className="text-sm leading-relaxed">
                  Среди них могут быть пропущенные при разметке недочёты и ошибочные выводы. Руководитель может подтвердить или снять замечание в карточке визита.
                  Снятые замечания исчезают из сводок.
                </p>
              </div>
            </aside>
          ) : null}
          {d.shifts?.length ? <ShiftTable shifts={d.shifts} /> : null}
          {d.method ? <p className="text-muted max-w-4xl text-xs leading-relaxed">Как считали: {d.method}</p> : null}
        </section>
      ) : (
        <Card className="rounded-2xl p-6">
          <p className="text-muted text-sm">{d.message ?? "Учебные данные не загружены — измерить точность не на чем."}</p>
        </Card>
      )}

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* Как проверяется каждый вывод */}
        <section className="flex flex-col gap-4">
          <h2 id="trust-checks-title" className="text-foreground text-base font-medium">Как проверяется каждый вывод</h2>
          <Card className="overflow-hidden rounded-2xl p-0 xl:min-h-0 xl:flex-1">
            <ScrollShadow
              aria-labelledby="trust-checks-title"
              className="p-6 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent xl:min-h-0 xl:flex-1 xl:contain-size"
              data-scrollbar="thin"
              role="region"
              size={24}
              tabIndex={0}
            >
              <Timeline>
                {STEPS.map((st, i) => (
                  <Timeline.Item key={st.title} status={st.tone === "success" ? "success" : "current"}>
                    <Timeline.Rail>
                      <Timeline.Marker style={{borderWidth: 0}}>
                        <span className="text-[11px] font-medium tabular-nums">{i + 1}</span>
                      </Timeline.Marker>
                      <Timeline.Connector />
                    </Timeline.Rail>
                    <Timeline.Content>
                      <div className="flex flex-col gap-1 pb-5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-foreground text-sm font-medium">{st.title}</span>
                          {st.tone === "success" ? (
                            <Chip color="success" size="sm" variant="soft">
                              проверка кодом, без модели
                            </Chip>
                          ) : null}
                        </div>
                        <p className="text-foreground text-sm leading-relaxed">{st.what}</p>
                        <p className="text-muted text-xs leading-relaxed">Отсекает: {st.cuts}</p>
                      </div>
                    </Timeline.Content>
                  </Timeline.Item>
                ))}
              </Timeline>
            </ScrollShadow>
          </Card>
        </section>

        {/* Что если */}
        <section className="flex flex-col gap-4">
          <h2 className="text-foreground text-base font-medium">Когда что-то не так</h2>
          <Case title="Если данных мало">
            Слишком короткий или неразборчивый разговор не оценивается: баллов нет, причина не называется, визит помечен серым «недостаточно данных» и не портит
            сводку.
            {insufficientExample ? (
              <DrilldownLink className="text-accent link-quiet mt-1 inline-flex items-center gap-1 text-sm" to={`/visits/${insufficientExample.id}`}>
                Пример такого визита: {insufficientExample.shift.location}, визит {insufficientExample.no}
                <ArrowRight className="size-3.5" />
              </DrilldownLink>
            ) : null}
          </Case>
          <Case title="Если случилась ошибка">
            Запись помечается красным с понятным текстом причины, например «В записи не удалось расслышать речь». Рядом кнопка «Разобрать заново»; остальные записи
            выезда это не задевает. Нет сети в автобусе — запись ждёт в браузере и отправляется сама.
          </Case>
          <Case title="Последнее слово за руководителем">
            Любой вывод можно подтвердить или снять одной кнопкой на карточке находки. Снятый вывод остаётся виден в визите, чтобы его можно было вернуть, но
            из сводок, причин отказов и памятки он исчезает сразу.
          </Case>
        </section>
      </div>

      {/* Ограничения */}
      <section className="flex flex-col gap-4">
        <h2 className="text-foreground text-base font-medium">Ограничения</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {LIMITS.map((l) => (
            <Card key={l.title} className="rounded-2xl p-5">
              <div className="flex flex-col gap-1.5">
                <span className="text-foreground text-sm font-medium">{l.title}</span>
                <p className="text-muted text-sm leading-relaxed">{l.text}</p>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

function toneOf(v: number | null | undefined): "success" | undefined {
  return v != null && v >= 85 ? "success" : undefined;
}

function Metric({value, suffix, label, sub, tone}: {value: number | null; suffix?: string; label: string; sub: string; tone?: "success"}) {
  return (
    <Card className="rounded-2xl p-5">
      <div className="flex flex-col gap-2">
        <BigNumber suffix={suffix} tone={tone} value={value} />
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground text-sm">{label}</span>
          <span className="text-muted text-xs leading-snug">{sub}</span>
        </div>
      </div>
    </Card>
  );
}

function Case({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <Card className="rounded-2xl p-5">
      <div className="flex items-start gap-3">
        <CircleCheckFill className="text-success mt-0.5 size-4 shrink-0" />
        <div className="flex flex-col gap-1">
          <span className="text-foreground text-sm font-medium">{title}</span>
          <div className="text-muted flex flex-col gap-1 text-sm leading-relaxed">{children}</div>
        </div>
      </div>
    </Card>
  );
}

function Pct({v}: {v: number | null}) {
  if (v == null) return <span className="text-muted">—</span>;
  const tone = v >= 85 ? "bg-success" : v >= 70 ? "bg-warning" : "bg-danger";
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="bg-default hidden h-1.5 w-16 overflow-hidden rounded-full sm:block">
        <span className={`${tone} block h-full rounded-full`} style={{width: `${v}%`}} />
      </span>
      <span className="text-foreground w-10 text-right tabular-nums">{v}%</span>
    </span>
  );
}

function ShiftTable({shifts}: {shifts: QualityShift[]}) {
  const cols = "grid-cols-[minmax(0,1.3fr)_7.5rem_repeat(4,minmax(0,1fr))]";
  const percent = (value: number | null) => value == null ? "—" : `${value}%`;
  return (
    <ResponsiveRows desktop={<Card className="overflow-x-auto rounded-2xl p-2">
      <div className="min-w-[760px]">
        <div className={`text-muted grid ${cols} gap-3 px-4 pb-2 pt-2 text-xs`}>
          <span>Выезд</span>
          <span className="text-right">Визитов найдено</span>
          <span className="text-right">Итог визита</span>
          <span className="text-right">Причина отказа</span>
          <span className="text-right">Чья причина</span>
          <span className="text-right">Ошибки найдены</span>
        </div>
        {shifts.map((s) => (
          <div key={s.key} className={`grid ${cols} items-center gap-3 rounded-xl px-4 py-3 text-sm`}>
            <div className="flex min-w-0 flex-col">
              <span className="text-foreground truncate font-medium">{s.location}</span>
              <span className="text-muted truncate text-xs">{s.manager}</span>
            </div>
            <span className="text-foreground text-right tabular-nums">
              {s.processed ? `${s.matched} из ${s.visits_truth}` : <span className="text-muted">не разобран</span>}
            </span>
            <Pct v={s.outcome_accuracy_pct} />
            <Pct v={s.reason_accuracy_pct} />
            <Pct v={s.cause_accuracy_pct} />
            <Pct v={s.error_recall_pct} />
          </div>
        ))}
      </div>
    </Card>}>
      <RowCards label="Точность по выездам">
        {shifts.map((shift) => (
          <RowCard key={shift.key} meta={shift.manager} title={shift.location}>
            {shift.processed ? (
              <>
                <p className="text-muted text-xs">
                  Визитов найдено <strong className="text-foreground ml-0.5 text-sm font-semibold tabular-nums">{shift.matched} из {shift.visits_truth}</strong>
                </p>
                <RowMetrics items={[
                  {label: "Итог визита", value: percent(shift.outcome_accuracy_pct)},
                  {label: "Причина отказа", value: percent(shift.reason_accuracy_pct)},
                  {label: "Чья причина", value: percent(shift.cause_accuracy_pct)},
                  {label: "Ошибки найдены", value: percent(shift.error_recall_pct)},
                ]} />
              </>
            ) : <p className="text-muted text-sm">Выезд ещё не разобран</p>}
          </RowCard>
        ))}
      </RowCards>
    </ResponsiveRows>
  );
}
