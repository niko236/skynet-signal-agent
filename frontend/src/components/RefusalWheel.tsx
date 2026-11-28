import {useMemo} from "react";

import type {Signals} from "../api/types";
import {EmotionWheel} from "./ui/emotion-wheel-v2";

export const REFUSAL_WHEEL_LIMIT = 8;
const shortLabels: Record<string, string> = {
  seasonal: "Сезонность",
  first_payment: "Первый платёж",
  no_coverage: "Нет сети",
  competitor: "Конкуренты",
  not_decision_maker: "Решает другой",
  just_asking: "Без покупки",
  timing: "Сроки",
};

interface RefusalWheelProps {
  reasons: Pick<Signals["reasons"][number], "code" | "title" | "count">[];
  activeCode: string | null;
  className?: string;
  onSelect: (code: string | null) => void;
  onHover?: (code: string | null) => void;
}

export function RefusalWheel({reasons, activeCode, className, onSelect, onHover}: RefusalWheelProps) {
  const segments = useMemo(
    () => reasons.slice(0, REFUSAL_WHEEL_LIMIT).map(({code, title, count}) => ({
      id: code,
      label: shortLabels[code] ?? (title.length > 14 ? title.slice(0, 13) + "…" : title),
      value: count,
    })),
    [reasons],
  );

  return (
    <EmotionWheel
      activeId={segments.some((segment) => segment.id === activeCode) ? activeCode : null}
      aria-label="Причины отказов"
      className={className}
      maxValue={Math.max(1, ...segments.map((segment) => segment.value))}
      palette="green"
      segments={segments}
      onSegmentHover={onHover ? (segment) => onHover(segment?.id ?? null) : undefined}
      onSegmentSelect={(segment) => onSelect(segment?.id ?? null)}
    />
  );
}
