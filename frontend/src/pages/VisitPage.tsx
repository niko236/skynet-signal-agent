import {Clock} from "@gravity-ui/icons";
import {Card} from "@heroui/react";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Link as RouterLink, useParams, useSearchParams} from "react-router-dom";

import type {Finding, ReferenceVersion} from "../api/types";
import {api, referenceVersions, withBase} from "../api/client";
import {AudioPlayer, type AudioPlayerHandle} from "../components/AudioPlayer";
import {Transcript, type TranscriptHandle} from "../components/Transcript";
import {ChecklistScoreHelp, ErrorState, LoadingState, ManagerLink, PageContainer, PageHeader, TrainingChip} from "../components/ui";
import {ChecklistScale} from "../components/visit/ChecklistScale";
import {ConversationTimeline} from "../components/visit/ConversationTimeline";
import {FindingsSection} from "../components/visit/FindingsSection";
import {PriceCheckList} from "../components/visit/PriceCheckList";
import {VisitSummary} from "../components/visit/VisitSummary";
import {fmtDate, fmtDuration, plural} from "../lib/format";
import {DrilldownLink} from "../lib/drilldown";
import {PlayerContext, type PlayerApi} from "../lib/player";
import {useApi} from "../lib/useApi";

export function VisitPage() {
  const {id} = useParams();
  const visitId = Number(id);
  const [params] = useSearchParams();
  const {data, error, loading, reload, setData} = useApi(() => api.visit(visitId), [visitId]);
  const regVersions = useApi(() => referenceVersions("regulation").catch(() => null));
  const catVersions = useApi(() => referenceVersions("catalog").catch(() => null));

  const player = useRef<AudioPlayerHandle>(null);
  const transcript = useRef<TranscriptHandle>(null);
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [currentSec, setCurrentSec] = useState<number | null>(null);

  const seek = useCallback<PlayerApi["seek"]>(
    (sec, segIdx) => {
      if (sec != null) player.current?.seek(sec);
      let idx = segIdx ?? null;
      if (idx == null && sec != null && data) {
        const s = [...data.segments].reverse().find((x) => x.start_sec != null && x.start_sec <= sec + 0.05);
        idx = s?.idx ?? null;
      }
      if (idx != null) transcript.current?.focus(idx);
    },
    [data],
  );

  // Переход со страницы выезда: ?t=секунды&seg=номер реплики
  const jumped = useRef<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const key = `${visitId}:${params.toString()}`;
    if (jumped.current === key) return;
    const t = params.get("t");
    const seg = params.get("seg");
    if (t == null && seg == null) return;
    jumped.current = key;
    const timer = setTimeout(() => seek(t != null ? Number(t) : null, seg != null ? Number(seg) : null), 150);
    return () => clearTimeout(timer);
  }, [data, params, seek, visitId]);

  const onTime = useCallback(
    (sec: number) => {
      if (!data) return;
      setCurrentSec(sec);
      const s = data.segments.find((x) => x.start_sec != null && x.end_sec != null && sec >= x.start_sec && sec < x.end_sec + 0.6);
      setPlayingIdx(s?.idx ?? null);
    },
    [data],
  );

  const ctx = useMemo<PlayerApi>(() => ({visitId, seek}), [visitId, seek]);

  if (error || !data) {
    return (
      <PageContainer wide>
        <PageHeader back={{href: "/#dashboard-shifts", label: "К выездам"}} title="Визит" />
        {loading && !data ? <LoadingState rows={6} /> : <ErrorState message={error ?? "Визит не найден"} onRetry={reload} />}
      </PageContainer>
    );
  }

  const v = data;
  const updateFinding = (f: Finding) => setData((d) => ({...d, findings: d.findings.map((x) => (x.id === f.id ? f : x))}));
  const reds = v.findings.filter((f) => f.kind === "error" && f.severity === "red" && f.review !== "rejected").length;
  const vx = v as typeof v & {regulation_version?: string | number | null; catalog_version?: string | number | null};
  const dur = v.start_sec != null && v.end_sec != null ? v.end_sec - v.start_sec : null;

  return (
    <PlayerContext.Provider value={ctx}>
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-6 px-5 pb-12 pt-5">
        <PageHeader
          back={{href: `/shifts/${v.shift.id}?tab=visits`, label: "К выезду"}}
          badges={v.is_training ? <TrainingChip /> : null}
          title={`Визит ${v.no}`}
          description={
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
              <DrilldownLink
                className="link-quiet bg-default text-foreground hover:bg-default-hover min-w-0 rounded-full px-2.5 py-1 [overflow-wrap:anywhere]"
                to={`/shifts/${v.shift.id}`}
              >
                Выезд · {v.shift.location} · {fmtDate(v.shift.date)}
              </DrilldownLink>
              <ManagerLink id={v.manager.id} name={v.manager.name} />
              {dur != null ? (
                <span className="bg-default flex items-center gap-1.5 rounded-full px-2 py-1 tabular-nums">
                  <Clock aria-hidden className="size-3.5" />
                  {fmtDuration(dur)}
                </span>
              ) : null}
            </div>
          }
        />

        <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_440px]">
          {/* Левая колонка: разбор */}
          <div className="@container order-1 flex min-w-0 flex-col gap-6 xl:order-none">
            {v.segments.some((x) => x.start_sec != null) ? (
              <Card className="rounded-2xl px-5 py-4">
                <Card.Content className="p-0">
                  <ConversationTimeline
                    currentSec={v.media_url ? currentSec : null}
                    endSec={v.end_sec}
                    findings={v.findings}
                    segments={v.segments}
                    stages={v.stages}
                    startSec={v.start_sec}
                    title="Как шёл разговор"
                    onJump={seek}
                  />
                </Card.Content>
              </Card>
            ) : null}

            <VisitSummary reds={reds} v={v} onChanged={reload} />

            <section className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-foreground text-base font-medium">
                  Чек-лист менеджера
                  {v.score_pct != null ? <span className="text-muted"> · {v.score_pct}% от максимума</span> : null}
                </h2>
                <ChecklistScoreHelp text="Балл пункта по шкале от 0 до 5 зависит от доли выполненных элементов. Общий балл учитывает применимые пункты." />
              </div>
              <ChecklistScale items={v.checklist} />
            </section>

            <FindingsSection findings={v.findings} insufficient={!!v.insufficient_data} onChange={updateFinding} />

            <PriceCheckList rows={v.price_check} />

            {vx.regulation_version != null || vx.catalog_version != null ? (
              <p className="text-muted text-xs leading-relaxed">
                Разбор по{" "}
                {vx.regulation_version != null ? (
                  <RouterLink className="link-quiet hover:text-accent" to="/regulation">
                    регламенту {versionLabel(vx.regulation_version, regVersions.data)}
                  </RouterLink>
                ) : null}
                {vx.regulation_version != null && vx.catalog_version != null ? " и " : null}
                {vx.catalog_version != null ? (
                  <RouterLink className="link-quiet hover:text-accent" to="/price">
                    прайсу {versionLabel(vx.catalog_version, catVersions.data)}
                  </RouterLink>
                ) : null}
              </p>
            ) : null}
          </div>

          {/* Правая панель: плеер и расшифровка. Уже 1280 — плеер липнет сверху, расшифровка уходит вниз. */}
          <aside className="contents xl:sticky xl:top-20 xl:flex xl:h-[calc(100dvh-6rem)] xl:flex-col xl:gap-3">
            <Card className="bg-surface/95 sticky top-16 z-20 order-0 rounded-2xl p-4 backdrop-blur xl:static xl:order-none xl:shrink-0">
              <Card.Content className="p-0">
                <AudioPlayer
                  ref={player}
                  endSec={v.end_sec}
                  showStages={false}
                  src={v.media_url ? withBase(v.media_url) : v.media_url}
                  stages={v.stages}
                  startSec={v.start_sec}
                  onStage={(st) => seek(st.start_sec, st.start_idx)}
                  onTime={onTime}
                />
              </Card.Content>
            </Card>
            <Card className="order-2 flex min-h-0 flex-col rounded-2xl p-0 xl:order-none xl:flex-1">
              <div className="flex items-baseline justify-between gap-2 px-5 pb-1 pt-4">
                <h2 className="text-foreground text-base font-medium">Расшифровка</h2>
                <span className="text-muted text-xs tabular-nums">
                  {v.segments.length} {plural(v.segments.length, ["реплика", "реплики", "реплик"])}
                </span>
              </div>
              <div className="sv-scroll min-h-0 flex-1 px-2 pb-2 xl:overflow-y-auto" data-transcript-scroll>
                <Transcript ref={transcript} findings={v.findings} playingIdx={playingIdx} segments={v.segments} />
              </div>
            </Card>
          </aside>
        </div>
      </div>
    </PlayerContext.Provider>
  );
}

/** «версии 0.1» или «от 28 ноября 2026» — по номеру версии из журнала версий. */
function versionLabel(v: string | number, list: ReferenceVersion[] | null | undefined): string {
  const found = typeof v === "number" ? list?.find((x) => x.id === v) : undefined;
  if (found) return `от ${fmtDate(found.created_at.slice(0, 10))}${found.filename ? ` (${found.filename})` : ""}`;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return `от ${fmtDate(v.slice(0, 10))}`;
  return `версии ${v}`;
}
