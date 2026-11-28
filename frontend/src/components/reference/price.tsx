import type {DataGridColumn} from "@heroui-pro/react";
import type {ReactNode} from "react";

import {ArrowUpRightFromSquare} from "@gravity-ui/icons";
import {Card, Chip, Disclosure, Link, Table} from "@heroui/react";
import {DataGrid} from "@heroui-pro/react";

import type {Catalog} from "../../api/types";
import {fmtDate, fmtRub, plural} from "../../lib/format";
import {ResponsiveRows, RowCard, RowCards} from "../ResponsiveRows";
import {SectionTitle} from "../ui";

export function getPriceSource(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function PriceSource({url, viewed}: {url?: string; viewed?: string}) {
  const source = getPriceSource(url);
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      {source ? (
        <Link className="min-w-0 gap-1 text-xs" href={source.href} rel="noreferrer" target="_blank">
          <span className="[overflow-wrap:anywhere]">{source.hostname.replace(/^www\./, "")}</span>
          <ArrowUpRightFromSquare aria-hidden className="size-3 shrink-0" />
        </Link>
      ) : <span className="text-muted text-xs">Источник не указан</span>}
      {viewed && (
        <time className="text-muted whitespace-nowrap text-xs tabular-nums" dateTime={viewed} title={`Цена просмотрена ${fmtDate(viewed)}`}>
          {viewed.split("-").reverse().join(".")}
        </time>
      )}
    </span>
  );
}

function PriceDetails({label, children, className = "bg-default/40"}: {label: string; children: ReactNode; className?: string}) {
  return (
    <Disclosure className={`rounded-xl ${className}`}>
      <Disclosure.Heading>
        <Disclosure.Trigger className="text-foreground hover:bg-default/55 flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium">
          {label}
          <Disclosure.Indicator className="text-muted" />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="text-muted flex min-w-0 flex-col gap-2 px-3 pb-3 pt-0 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {children}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

const calculationTitles = new Map([
  ["min_entry", "Первый платёж со своим роутером"],
  ["max_entry", "Первый платёж за год с оборудованием"],
  ["season_180", "Абонемент на сезон"],
]);

function CalculationCard({fact}: {fact: Catalog["facts"][number]}) {
  const title = calculationTitles.get(fact.id);
  const text = fact.text.replace(/(\d) (?=\d{3}(?:\D|$)|₽)/g, "$1\u00a0");
  const explanation = (
    <>
      <p className="whitespace-pre-line text-pretty">{text}</p>
      {(fact.source_url || fact.viewed_at) && <PriceSource url={fact.source_url} viewed={fact.viewed_at} />}
    </>
  );
  return (
    <Card className="min-w-0 rounded-2xl">
      <Card.Content className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Card.Title className="text-sm font-medium leading-snug text-pretty md:min-h-10">
            {title ?? "Расчёт по прайсу"}
          </Card.Title>
          {fact.amount != null && (
            <strong className="text-foreground text-3xl font-semibold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]">
              {fmtRub(fact.amount)}
            </strong>
          )}
        </div>
        {title && fact.amount != null
          ? <PriceDetails label="Состав расчёта">{explanation}</PriceDetails>
          : <div className="text-muted flex flex-col gap-2 text-sm leading-relaxed [overflow-wrap:anywhere]">{explanation}</div>}
      </Card.Content>
    </Card>
  );
}

type PriceRow = {id: string; name: string; price: string; monthly?: boolean; note?: string; url?: string; viewed?: string};

const priceColumns: DataGridColumn<PriceRow>[] = [
  {
    id: "name",
    header: "Позиция",
    isRowHeader: true,
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
        <span className="text-foreground text-sm font-medium">{row.name}</span>
        {row.note && <span className="text-muted text-xs leading-normal">{row.note}</span>}
      </span>
    ),
  },
  {
    id: "price",
    header: "Цена",
    align: "end",
    cell: (row) => (
      <span className="flex flex-wrap items-baseline justify-end gap-x-1.5">
        <span className="text-foreground text-sm font-medium tabular-nums">{row.price}</span>
        {row.monthly && <span className="text-muted text-xs">в месяц</span>}
      </span>
    ),
  },
  {id: "src", header: "Источник", cell: (row) => <PriceSource url={row.url} viewed={row.viewed} />},
];

export function PriceSections({c}: {c: Catalog}) {
  const otherRows: PriceRow[] = [
    ...c.connection.map((x) => ({id: `connection-${x.id}`, name: x.name, price: fmtRub(x.price), note: x.note, url: x.source_url, viewed: x.viewed_at})),
    ...c.equipment.map((x) => ({
      id: `equipment-${x.id}`,
      name: x.name,
      price: fmtRub(x.price ?? x.price_per_month),
      monthly: x.price == null && x.price_per_month != null,
      note: x.note,
      url: x.source_url,
      viewed: x.viewed_at,
    })),
  ];
  const facts = c.facts ?? [];
  const real = facts.filter((f) => !f.computed);
  const computed = facts.filter((f) => f.computed);
  const included = c.included_free ?? [];
  const training = c.training_conditions ?? [];
  return (
    <>
      {facts.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Расчётные суммы</SectionTitle>
          {computed.length > 0 && (
            <div className="grid items-start gap-3 md:grid-cols-3">
              {computed.map((fact) => <CalculationCard key={fact.id} fact={fact} />)}
            </div>
          )}
          {real.length > 0 && (
            <Card className="rounded-2xl">
              <Card.Content className="flex flex-col gap-3">
                {real.map((fact) => (
                  <div key={fact.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-foreground min-w-0 flex-1 basis-80 text-sm leading-relaxed [overflow-wrap:anywhere]">{fact.text}</p>
                    {(fact.source_url || fact.viewed_at) && <PriceSource url={fact.source_url} viewed={fact.viewed_at} />}
                  </div>
                ))}
              </Card.Content>
            </Card>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionTitle>Тарифы для частного дома · {c.tariffs.length}</SectionTitle>
        <div className="grid gap-3 md:grid-cols-2">
          {c.tariffs.map((t) => (
            <TariffTable key={t.id} tariff={t} />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle>Подключение и оборудование</SectionTitle>
        <ResponsiveRows desktop={
          <DataGrid aria-label="Подключение и оборудование" columns={priceColumns} data={otherRows} getRowId={(row) => row.id} verticalAlign="top" />
        }>
          <RowCards label="Подключение и оборудование">
            {otherRows.map((row) => (
              <RowCard key={row.id} title={row.name}>
                <p className="text-foreground flex flex-wrap items-baseline gap-1.5 text-[23px] font-semibold leading-none tracking-tight tabular-nums">
                  {row.price}
                  {row.monthly && <span className="text-muted text-xs font-normal tracking-normal">в месяц</span>}
                </p>
                {row.note && <p className="text-muted text-sm leading-snug text-pretty [overflow-wrap:anywhere]">{row.note}</p>}
                <PriceSource url={row.url} viewed={row.viewed} />
              </RowCard>
            ))}
          </RowCards>
        </ResponsiveRows>
        {included.length > 0 && (
          <Card className="rounded-2xl">
            <Card.Content className="flex flex-col gap-2.5">
              <h3 className="text-foreground text-sm font-medium">Входит в тариф бесплатно</h3>
              <ul className="text-muted grid gap-x-5 gap-y-1.5 text-sm sm:grid-cols-2">
                {included.map((item) => <li key={item.id} className="[overflow-wrap:anywhere]">{item.name}</li>)}
              </ul>
              {c.included_free_source_url && <PriceSource url={c.included_free_source_url} />}
            </Card.Content>
          </Card>
        )}
      </section>

      {training.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Учебные условия · {training.length}</SectionTitle>
          <div className="grid gap-3 md:grid-cols-2">
            {training.map((t) => (
              <Card key={t.id} className="rounded-2xl bg-[color-mix(in_oklab,var(--surface)_78%,var(--default))]">
                <Card.Content className="flex flex-col gap-2">
                  <Chip className="self-start" color="warning" size="sm" variant="soft">
                    учебное условие
                  </Chip>
                  <p className="text-foreground text-sm">{t.text}</p>
                  {t.source_url ? <PriceSource url={t.source_url} /> : null}
                </Card.Content>
              </Card>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function TariffTable({tariff}: {tariff: Catalog["tariffs"][number]}) {
  const includes = tariff.includes ?? [];
  const seasonal = tariff.subscriptions.some((subscription) => subscription.days === 180);
  return (
    <article className="flex min-w-0 flex-col gap-2.5">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="text-foreground min-w-0 text-base font-medium [overflow-wrap:anywhere]">{tariff.name}</h3>
        {tariff.speed_mbit != null && (
          <Chip className="shrink-0 tabular-nums" size="sm" variant="soft">{tariff.speed_mbit} Мбит/с</Chip>
        )}
      </header>
      <Table>
        <Table.ScrollContainer>
          <Table.Content aria-label={`Оплата тарифа «${tariff.name}»`} className="table-fixed">
            <Table.Header>
              <Table.Column className="max-sm:px-2.5" id="period" isRowHeader style={{width: "35%"}}>Период</Table.Column>
              <Table.Column className="text-right max-sm:px-2.5" id="monthly" style={{width: "29%"}}>В месяц</Table.Column>
              <Table.Column className="text-right max-sm:px-2.5" id="upfront">Платёж сразу</Table.Column>
            </Table.Header>
            <Table.Body>
              <Table.Row id="without-subscription">
                <Table.Cell className="[overflow-wrap:anywhere] max-sm:px-2.5">Помесячно</Table.Cell>
                <Table.Cell className="text-right font-semibold tabular-nums [overflow-wrap:anywhere] max-sm:px-2.5">
                  {fmtRub(tariff.monthly_no_subscription)}
                </Table.Cell>
                <Table.Cell className="text-muted text-right max-sm:px-2.5">—</Table.Cell>
              </Table.Row>
              {tariff.subscriptions.map((subscription, index) => (
                <Table.Row id={`subscription-${index}`} key={`subscription-${index}`}>
                  <Table.Cell className="align-top max-sm:px-2.5">
                    {subscription.days} {plural(subscription.days, ["день", "дня", "дней"])}
                  </Table.Cell>
                  <Table.Cell className="text-right align-top font-semibold tabular-nums [overflow-wrap:anywhere] max-sm:px-2.5">
                    {fmtRub(subscription.per_month)}
                  </Table.Cell>
                  <Table.Cell className="text-right align-top tabular-nums [overflow-wrap:anywhere] max-sm:px-2.5">
                    <span className="block">{fmtRub(subscription.pay_at_once)}</span>
                    {subscription.discount_pct != null && (
                      <span className="text-muted block text-xs">Скидка {subscription.discount_pct}{"\u00a0"}%</span>
                    )}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
        <Table.Footer className="flex-col items-stretch gap-2 max-sm:px-2.5">
          {(includes.length > 0 || seasonal) && (
            <PriceDetails className="bg-surface" label="Условия тарифа">
              {includes.length > 0 && (
                <ul className="flex list-disc flex-col gap-1 pl-4">
                  {includes.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              )}
              {seasonal && <p>Абонемент на 180 дней подходит на сезон, зимой платить не нужно.</p>}
            </PriceDetails>
          )}
          <PriceSource url={tariff.source_url} viewed={tariff.viewed_at} />
        </Table.Footer>
      </Table>
    </article>
  );
}
