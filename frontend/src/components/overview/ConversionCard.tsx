import {useLayoutEffect, useRef, useState} from "react";

import type {Overview} from "../../api/types";
import {fmtDate, plural, WORDS} from "../../lib/format";
import {PEAK_GREEN_ACCENT, PeakChart} from "../ui/peak-chart";

interface ConversionCardProps {
  rows: NonNullable<Overview["trend"]>;
  totals: Overview["totals"];
  norm?: string | null;
  onOpen: (id: number) => void;
  activeIndex?: number;
}

const axisDate = new Intl.DateTimeFormat("ru-RU", {day: "2-digit", month: "2-digit", timeZone: "UTC"});

export function ConversionCard({rows, totals, norm, onOpen, activeIndex}: ConversionCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({width: 0, height: 0});

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container) return;
    const measure = () => {
      const {clientWidth: width, clientHeight: height} = container;
      setSize((previous) => previous.width === width && previous.height === height ? previous : {width, height});
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const {applications, visits, conversion_pct} = totals;
  const caption = `${applications} ${plural(applications, ["заявка", "заявки", "заявок"])} из ${visits} ${plural(visits, ["визита", "визитов", "визитов"])}`;

  return (
    <div ref={ref} className="overview-peak">
      {size.width > 0 && size.height > 0 && (
        <PeakChart
          accent={PEAK_GREEN_ACCENT}
          activeIndex={activeIndex}
          axisLabels={rows.map((row) => axisDate.format(new Date(row.date)))}
          caption={caption}
          className="overview-peak-content"
          data={rows.map((row) => row.conversion_pct)}
          font="var(--font-sans)"
          height={size.height}
          labels={rows.map((row) => `${row.location} · ${fmtDate(row.date)}`)}
          locale="ru-RU"
          onPointPress={rows.length > 0 ? (index) => onOpen(rows[index].id) : undefined}
          periods={[]}
          title="Конверсия в заявку"
          trend="none"
          updatedText={norm ? WORDS.cap(norm) : ""}
          value={conversion_pct}
          width={size.width}
        />
      )}
    </div>
  );
}
