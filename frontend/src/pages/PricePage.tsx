import {AnchorsTabs} from "../components/AnchorsTabs";
import {Link} from "@heroui/react";

import {api} from "../api/client";
import {getPriceSource, PriceSections} from "../components/reference/price";
import {VersionHistory, VersionPanel} from "../components/reference/VersionPanel";
import {ErrorState, LoadingState, PageContainer, PageHeader} from "../components/ui";
import {fmtDate, plural} from "../lib/format";
import {useApi} from "../lib/useApi";

/** «Прайс»: с чем сверяются суммы, названные продавцом. Версии и загрузка нового прайса файлом. */
export function PricePage() {
  const {data, error, loading, reload} = useApi(() => api.regulation());
  if (error || !data) {
    return (
      <PageContainer wide>
        <PageHeader title="Якоря" />
      <AnchorsTabs current="price" />
        {loading && !data ? <LoadingState rows={4} /> : <ErrorState message={error ?? "Нет данных"} onRetry={reload} />}
      </PageContainer>
    );
  }
  const c = data.catalog;
  const sources = [...new Set([...c.tariffs, ...c.connection, ...c.equipment].map((item) => item.source_url))]
    .map(getPriceSource)
    .filter((source) => source !== null);
  const firstSource = sources[0];
  const site = firstSource && sources.every((source) => source.origin === firstSource.origin) ? firstSource : null;
  const sourceCount = `${sources.length} ${plural(sources.length, ["страница", "страницы", "страниц"])}`;
  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-8 px-5 pb-14 pt-5">
      <PageHeader title="Якоря" />
      <AnchorsTabs current="price" />
      <VersionPanel
        current={[
          {label: "Цены просмотрены", value: <time dateTime={c.viewed_at}>{fmtDate(c.viewed_at)}</time>},
          {
            label: "Источники",
            value: (
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                {site && (
                  <Link className="text-sm" href={site.origin} rel="noreferrer" target="_blank">
                    {site.hostname.replace(/^www\./, "")}
                  </Link>
                )}
                <span className={site ? "text-muted" : undefined}>{sources.length ? sourceCount : "Ссылок нет"}</span>
              </span>
            ),
          },
          {
            label: "Позиции",
            value: `${c.tariffs.length} ${plural(c.tariffs.length, ["тариф", "тарифа", "тарифов"])} · ${c.connection.length} ${plural(c.connection.length, ["вариант", "варианта", "вариантов"])} подключения · ${c.equipment.length} ${plural(c.equipment.length, ["позиция", "позиции", "позиций"])} оборудования`,
          },
        ]}
        kind="catalog"
        onApplied={reload}
      />
      <PriceSections c={c} />
      <VersionHistory key={c.viewed_at + c.tariffs.length} kind="catalog" />
    </div>
  );
}
