import {Button, Input, Label, ListBox, Select, TextField} from "@heroui/react";
import {useEffect, useMemo, useState} from "react";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";

import {api} from "../api/client";
import {CompetitorsBlock, DistrictsBlock, QuestionsBlock, ReasonsBlock, SignalsHero, type SignalDisclosures} from "../components/signals/blocks";
import {ErrorState, LoadingState, PageHeader} from "../components/ui";
import {useApi} from "../lib/useApi";

const PERIODS = [
  {id: "all", label: "За всё время"},
  {id: "30", label: "Последние 30 дней"},
  {id: "90", label: "Последние 3 месяца"},
  {id: "year", label: "С начала года"},
  {id: "custom", label: "Свой период"},
];

function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type SignalsState = {expanded: string[]; allQuestions: boolean};
const DEFAULT_STATE: SignalsState = {expanded: [], allQuestions: false};

function jumpToSignal(id: string, focus = true) {
  const signal = document.getElementById(id);
  signal?.scrollIntoView({block: "start"});
  if (focus) signal?.querySelector<HTMLElement>("h2, button")?.focus({preventScroll: true});
}

export function SignalsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const period = params.get("period") ?? "all";
  const district = params.get("district") ?? "all";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const savedState = (location.state as {signals?: SignalsState} | null)?.signals;
  const state = savedState ?? DEFAULT_STATE;

  function saveState(next: SignalsState) {
    navigate(
      {pathname: location.pathname, search: location.search, hash: location.hash},
      {replace: true, state: {...location.state, signals: next}},
    );
  }

  const disclosures: SignalDisclosures = {
    expanded: state.expanded,
    onToggle: (id) => {
      const expanded = state.expanded.includes(id) ? state.expanded.filter((key) => key !== id) : [...state.expanded, id];
      saveState({...state, expanded});
    },
  };

  const range = useMemo(() => {
    if (period === "custom") return {from, to};
    if (period === "year") return {from: `${new Date().getFullYear()}-01-01`, to: ""};
    if (period === "all") return {from: "", to: ""};
    const d = new Date();
    d.setDate(d.getDate() - Number(period));
    return {from: iso(d), to: iso(new Date())};
  }, [period, from, to]);

  const q = {
    ...(range.from ? {from: range.from} : {}),
    ...(range.to ? {to: range.to} : {}),
    ...(district !== "all" ? {district} : {}),
  };
  const {data, error, loading, reload} = useApi(() => api.signals(q), [JSON.stringify(q)]);
  const hasSignals = Boolean(data?.visits);

  useEffect(() => {
    if (hasSignals && location.hash && !savedState) jumpToSignal(location.hash.slice(1), false);
  }, [hasSignals, location.hash, savedState]);

  // Районы для отбора — из первого ответа без отбора по району, чтобы список не сжимался.
  const [districts, setDistricts] = useState<string[]>([]);
  useEffect(() => {
    if (data && district === "all") setDistricts(data.districts.map((d) => d.district));
  }, [data, district]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v == null || v === "" ? next.delete(k) : next.set(k, v));
    setParams(next, {replace: true, state: location.state});
  };
  const filtered = period !== "all" || district !== "all";
  const districtOptions = district === "all" || districts.includes(district) ? districts : [...districts, district];

  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-6 px-5 pb-14 pt-5">
      <PageHeader title="Сигналы" />

      <div className="flex flex-wrap items-end gap-3">
        <Select aria-label="Период" className="min-w-0 max-w-52 flex-[1_1_8rem]" selectedKey={period} onSelectionChange={(k) => set({period: String(k) === "all" ? null : String(k)})}>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {PERIODS.map((p) => (
                <ListBox.Item key={p.id} id={p.id} textValue={p.label}>
                  {p.label}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        {period === "custom" ? (
          <>
            <TextField className="w-40" value={from} onChange={(v) => set({from: v})}>
              <Label className="sr-only">С какого дня</Label>
              <Input aria-label="С какого дня" type="date" />
            </TextField>
            <span className="text-muted pb-2 text-sm">—</span>
            <TextField className="w-40" value={to} onChange={(v) => set({to: v})}>
              <Label className="sr-only">По какой день</Label>
              <Input aria-label="По какой день" type="date" />
            </TextField>
          </>
        ) : null}
        <Select aria-label="Район" className="min-w-0 max-w-60 flex-[1_1_8rem]" selectedKey={district} onSelectionChange={(k) => set({district: String(k) === "all" ? null : String(k)})}>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="all" textValue="Все районы">
                Все районы
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {districtOptions.map((d) => (
                <ListBox.Item key={d} id={d} textValue={d}>
                  {d}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        {filtered ? (
          <Button variant="ghost" onPress={() => set({period: null, district: null, from: null, to: null})}>
            Сбросить отбор
          </Button>
        ) : null}
      </div>

      {error && !data ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        loading ? <LoadingState rows={4} /> : null
      ) : !data.visits ? (
        <p className="bg-default/50 text-muted rounded-2xl px-5 py-4 text-sm">За выбранный период и район визитов нет — сигналов пока нет.</p>
      ) : (
        <div className={`signals-content transition-opacity ${loading ? "opacity-60" : ""}`}>
          <SignalsHero data={data} onJump={jumpToSignal} onOpen={(id) => {
            if (!state.expanded.includes(id)) disclosures.onToggle(id);
            jumpToSignal(id);
          }} />
          <div className="signals-grid">
            <ReasonsBlock disclosures={disclosures} reasons={data.reasons} refusals={data.refusals} />
            <QuestionsBlock
              all={state.allQuestions}
              disclosures={disclosures}
              questions={data.questions}
              onToggleAll={() => saveState({...state, allQuestions: !state.allQuestions})}
            />
          </div>
          <div className="signals-grid">
            <CompetitorsBlock competitors={data.competitors} disclosures={disclosures} />
            <DistrictsBlock districts={data.districts} />
          </div>
        </div>
      )}
    </div>
  );
}
