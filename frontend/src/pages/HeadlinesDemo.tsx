import {KpiBoard, PageContainer, PageHeader} from "../components/ui";
import {type KpiInput, computeConclusion, computeKpis} from "../lib/kpis";

/** Только для разработки (/dev/headlines?case=…): главный блок в крайних случаях, расчёт по CONTRACT 13.1 и 13.3. */
const CASES: Record<string, KpiInput> = {
  "no-refusals": {visits: 12, applications: 12, seller: 0, external: 0, unknown: 0, checklistPct: 86, redErrors: 2, questions: 10, unanswered: 1},
  seller: {visits: 33, applications: 6, seller: 16, external: 10, unknown: 1, checklistPct: 52, redErrors: 62, questions: 70, unanswered: 40},
  external: {visits: 27, applications: 4, seller: 5, external: 17, unknown: 1, checklistPct: 71, redErrors: 12, questions: 30, unanswered: 6},
  "zero-seller": {visits: 31, applications: 4, seller: 0, external: 27, unknown: 0, checklistPct: 84, redErrors: 5, questions: 22, unanswered: 2},
  unclear: {visits: 14, applications: 2, seller: 2, external: 1, unknown: 9, checklistPct: null, redErrors: 3, questions: 4, unanswered: 1},
};

export function HeadlinesDemo() {
  const key = new URLSearchParams(location.search).get("case");
  const list = key && CASES[key] ? [[key, CASES[key]] as const] : Object.entries(CASES);
  return (
    <PageContainer wide>
      <PageHeader description="Постоянный каркас: контейнеры с числами, статус по нормам, вывод из таблицы правил" title="Главный блок: крайние случаи" />
      {list.map(([k, x]) => (
        <div key={k} className="flex flex-col gap-2">
          <span className="text-muted text-xs">случай: {k}</span>
          <KpiBoard conclusion={computeConclusion(x)} counts={{applications: x.applications, seller: x.seller, external: x.external, unknown: x.unknown}} kpis={computeKpis(x)} />
        </div>
      ))}
    </PageContainer>
  );
}
