import {useState} from "react";

import {ArrowUpRightFromSquare, ArrowUturnCcwLeft, Check, ShieldCheck, Xmark} from "@gravity-ui/icons";
import {Button, Chip, Link, Tooltip, toast} from "@heroui/react";

import type {Finding, Review} from "../api/types";
import {api} from "../api/client";
import {fmtRub} from "../lib/format";

import {Quote} from "./ui";
import {FINDING_KIND_TITLE, TONE_TEXT, ToneDot, type FindingX, type Tone} from "./visit/parts";

export const REVIEW: Record<Review, {title: string; color: "default" | "success" | "danger"}> = {
  pending: {title: "Ждёт проверки руководителем", color: "default"},
  confirmed: {title: "Подтверждено руководителем", color: "success"},
  rejected: {title: "Снято руководителем", color: "danger"},
};

const VERDICT: Record<string, {title: string; tone: string}> = {
  ai_ok: {title: "Проверено вторым агентом: согласился", tone: "text-success"},
  ai_corrected: {title: "Проверено вторым агентом: уточнил вывод", tone: "text-warning"},
  ai_rejected: {title: "Второй агент не нашёл подтверждения", tone: "text-muted"},
};

const ANSWERED: Record<string, {title: string; tone: Tone}> = {
  full: {title: "ответ полный", tone: "success"},
  partial: {title: "ответ неполный", tone: "warning"},
  none: {title: "ответа не было", tone: "danger"},
};

/** Что за находка — одной строкой сверху карточки: точка цвета-смысла и подпись. */
function kindLine(f: FindingX): {tone: Tone; label: string; extra?: {text: string; tone: Tone}} {
  switch (f.kind) {
    case "error":
      return f.severity === "red"
        ? {tone: "danger", label: "Ошибка · могла стоить продажи"}
        : {tone: "warning", label: "Ошибка · нарушение регламента"};
    case "question":
    case "objection":
      return {tone: f.kind === "question" ? "accent" : "warning", label: f.kind === "question" ? "Вопрос" : "Возражение", extra: f.answered ? {text: ANSWERED[f.answered]?.title ?? "", tone: ANSWERED[f.answered]?.tone ?? "none"} : undefined};
    case "practice":
      return {tone: "success", label: "Удачный приём", extra: f.worked === false ? {text: "не сработал", tone: "none"} : f.worked ? {text: "сработал", tone: "success"} : undefined};
    case "competitor": {
      const price = f.competitor_price == null || f.competitor_price === "" ? null : typeof f.competitor_price === "number" ? `${fmtRub(f.competitor_price)} в месяц` : String(f.competitor_price);
      const text = [f.competitor, price].filter(Boolean).join(", ");
      return {tone: "neutral", label: "Конкурент", extra: text ? {text, tone: "neutral"} : undefined};
    }
    default:
      return {tone: "neutral", label: FINDING_KIND_TITLE[f.kind]};
  }
}

/**
 * Находка разбора: что это → цитата → что произошло → как надо было.
 * Руководитель подтверждает или снимает вывод кнопками-значками в углу.
 */
export function FindingCard({
  finding,
  onChange,
  compact = false,
}: {
  finding: Finding;
  onChange: (f: Finding) => void;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState<Review | null>(null);
  const f = finding as FindingX;
  const rejected = f.review === "rejected";
  const k = kindLine(f);
  const verdict = VERDICT[f.verdict];

  const setReview = async (review: Review) => {
    setBusy(review);
    try {
      const updated = await api.review(f.id, review);
      onChange({...f, ...updated, review: updated.review ?? review});
      toast.success(
        review === "confirmed" ? "Вывод подтверждён" : review === "rejected" ? "Вывод снят, сводка пересчитается" : "Вывод вернули на проверку",
      );
    } catch (e) {
      toast.danger("Не удалось сохранить решение", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className={`bg-surface sv-lift @container flex flex-col gap-3 rounded-2xl p-5 ${rejected ? "opacity-60" : ""}`}
      data-finding={f.id}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <ToneDot tone={k.tone} />
            <span className={k.tone === "neutral" || k.tone === "accent" ? "text-muted" : TONE_TEXT[k.tone]}>{k.label}</span>
            {k.extra?.text ? (
              <>
                <span className="text-muted">·</span>
                <span className={k.extra.tone === "neutral" ? "text-foreground" : TONE_TEXT[k.extra.tone]}>{k.extra.text}</span>
              </>
            ) : null}
          </div>
          <h3 className={`text-foreground text-sm font-medium leading-snug ${rejected ? "line-through" : ""}`}>{f.title}</h3>
        </div>

        <div className="-mr-1.5 -mt-1.5 flex shrink-0 items-center gap-1">
          {verdict ? (
            <Tooltip delay={150}>
              <Tooltip.Trigger aria-label={verdict.title} className="flex size-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                <ShieldCheck className={`size-4 ${verdict.tone}`} />
              </Tooltip.Trigger>
              <Tooltip.Content>{verdict.title}</Tooltip.Content>
            </Tooltip>
          ) : null}
          {f.review === "pending" ? (
            <>
              <IconAction busy={busy === "confirmed"} label="Подтвердить вывод" onPress={() => setReview("confirmed")}>
                <Check className="size-4" />
              </IconAction>
              <IconAction busy={busy === "rejected"} label="Снять вывод" onPress={() => setReview("rejected")}>
                <Xmark className="size-4" />
              </IconAction>
            </>
          ) : (
            <>
              <Chip className="ml-1" color={f.review === "confirmed" ? "success" : "danger"} size="sm" variant="soft">
                {f.review === "confirmed" ? "подтверждено" : "снято"}
              </Chip>
              <IconAction busy={busy === "pending"} label="Вернуть на проверку" onPress={() => setReview("pending")}>
                <ArrowUturnCcwLeft className="size-4" />
              </IconAction>
            </>
          )}
        </div>
      </header>

      {f.quote ? <Quote quote={f.quote} segIdx={f.segment_idx} sec={f.start_sec} /> : null}

      {compact ? (
        f.detail ? <p className="text-muted text-sm leading-relaxed">{f.detail}</p> : null
      ) : (
        <div className="grid gap-x-6 gap-y-3 @xl:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="text-muted text-xs">Что произошло</span>
            <p className="text-foreground text-sm leading-relaxed">{f.detail || "—"}</p>
          </div>
          {f.fix ? (
            <div className="flex flex-col gap-1">
              <span className="text-muted text-xs">Как надо было</span>
              <p className="text-foreground text-sm leading-relaxed">{f.fix}</p>
              {f.source_url ? (
                <Link className="self-start text-xs no-underline hover:underline" href={f.source_url} rel="noreferrer" target="_blank">
                  Условие в прайсе на сайте SkyNet
                  <ArrowUpRightFromSquare className="ml-1 size-3" />
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </article>
  );
}

function IconAction({label, busy, onPress, children}: {label: string; busy: boolean; onPress: () => void; children: React.ReactNode}) {
  return (
    <Tooltip delay={150}>
      <Button isIconOnly aria-label={label} isPending={busy} size="sm" variant="tertiary" onPress={onPress}>
        {children}
      </Button>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}
