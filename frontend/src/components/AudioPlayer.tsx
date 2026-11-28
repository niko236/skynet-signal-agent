import {forwardRef, useEffect, useImperativeHandle, useRef, useState} from "react";

import {ArrowRotateLeft, PauseFill, PlayFill, VolumeSlash} from "@gravity-ui/icons";
import {Button, Slider, Tooltip} from "@heroui/react";
import {Segment} from "@heroui-pro/react";

import type {Stage} from "../api/types";
import {fmtTime} from "../lib/format";

export interface AudioPlayerHandle {
  seek: (sec: number) => void;
}

interface Props {
  src: string | null;
  startSec: number | null;
  endSec: number | null;
  stages: Stage[];
  onTime?: (sec: number) => void;
  onStage?: (stage: Stage) => void;
  /** Показывать строку этапов под плеером (на странице визита этапы показывает лента разговора). */
  showStages?: boolean;
}

/**
 * Плеер записи визита. Своего плеера в HeroUI нет — собран из Button, Slider, Segment и Tooltip.
 * Шкала охватывает только отрезок визита внутри записи смены; время везде — от начала записи.
 */
export const AudioPlayer = forwardRef<AudioPlayerHandle, Props>(function AudioPlayer(
  {src, startSec, endSec, stages, onTime, onStage, showStages = true},
  ref,
) {
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(startSec ?? 0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState("1");
  const [failed, setFailed] = useState(false);
  const min = startSec ?? 0;
  const max = Math.max(endSec ?? min + 1, min + 1);

  useImperativeHandle(ref, () => ({
    seek: (sec: number) => {
      const a = audio.current;
      if (!a || failed) return;
      a.currentTime = sec;
      setTime(sec);
      a.play().catch(() => undefined);
    },
  }));

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = Number(rate);
  }, [rate]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) {
      if (a.currentTime < min || a.currentTime >= max) a.currentTime = min;
      a.play().catch(() => undefined);
    } else a.pause();
  };

  const back = () => {
    const a = audio.current;
    if (a) a.currentTime = Math.max(min, a.currentTime - 10);
  };

  if (!src || failed) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-3">
          <span className="bg-default text-muted flex size-9 shrink-0 items-center justify-center rounded-full">
            <VolumeSlash className="size-4" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-foreground text-sm font-medium">{failed ? "Звук не загрузился" : "Звука нет — визит собран из расшифровки"}</span>
            <span className="text-muted text-xs leading-snug">Таймкод или цитата слева откроют нужную реплику ниже.</span>
          </div>
        </div>
        {showStages ? <StageRow stages={stages} onStage={onStage} /> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <audio
        ref={audio}
        preload="metadata"
        src={src}
        onError={() => setFailed(true)}
        onLoadedMetadata={(e) => {
          if (startSec != null && e.currentTarget.currentTime < 0.5) e.currentTarget.currentTime = startSec;
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setTime(t);
          onTime?.(t);
          if (t >= max && !e.currentTarget.paused) e.currentTarget.pause();
        }}
      />
      <div className="flex items-center gap-2">
        <Button isIconOnly aria-label={playing ? "Пауза" : "Слушать"} className="rounded-full" onPress={toggle}>
          {playing ? <PauseFill className="size-4" /> : <PlayFill className="size-4" />}
        </Button>
        <Tooltip>
          <Tooltip.Trigger>
            <Button isIconOnly aria-label="Назад на 10 секунд" className="rounded-full" size="sm" variant="ghost" onPress={back}>
              <ArrowRotateLeft className="size-4" />
            </Button>
          </Tooltip.Trigger>
          <Tooltip.Content>Назад на 10 секунд</Tooltip.Content>
        </Tooltip>
        <span className="font-mono text-xs tabular-nums">
          <span className="text-foreground">{fmtTime(time)}</span>
          <span className="text-muted"> / {fmtTime(max)}</span>
        </span>
        <Segment aria-label="Скорость" className="ml-auto" selectedKey={rate} size="sm" onSelectionChange={(k) => setRate(String(k))}>
          <Segment.Item id="1">1×</Segment.Item>
          <Segment.Item id="1.5">1,5×</Segment.Item>
          <Segment.Item id="2">2×</Segment.Item>
        </Segment>
      </div>
      <Slider
        aria-label="Позиция в записи"
        className="w-full"
        maxValue={max}
        minValue={min}
        step={0.5}
        value={Math.min(max, Math.max(min, time))}
        onChange={(v) => {
          const sec = Array.isArray(v) ? v[0] : v;
          if (audio.current) audio.current.currentTime = sec;
          setTime(sec);
        }}
      >
        <Slider.Track>
          <Slider.Fill />
          <Slider.Thumb />
        </Slider.Track>
      </Slider>
      {showStages ? <StageRow stages={stages} onStage={onStage} /> : null}
    </div>
  );
});

function StageRow({stages, onStage}: {stages: Stage[]; onStage?: (s: Stage) => void}) {
  if (!stages.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs">
      <span className="text-muted mr-1">Этапы разговора:</span>
      {stages.map((s) => (
        <button
          key={`${s.code}-${s.start_idx}`}
          className="hover:bg-default text-foreground cursor-pointer rounded-md px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          type="button"
          onClick={() => onStage?.(s)}
        >
          {s.title} <span className="text-accent font-mono tabular-nums">{fmtTime(s.start_sec)}</span>
        </button>
      ))}
    </div>
  );
}
