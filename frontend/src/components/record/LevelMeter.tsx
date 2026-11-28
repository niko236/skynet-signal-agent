import {useEffect, useRef, useState} from "react";

const BARS = 28;
const QUIET = 0.012; // ниже этого среднеквадратичного уровня микрофон «почти не слышит»
const QUIET_MS = 5000;

/**
 * Живой индикатор уровня микрофона: Web Audio AnalyserNode, 28 столбиков — уровень за последние ~3 секунды.
 * Если почти тихо дольше 5 секунд — сообщает наверх (предупреждение показывает страница).
 */
export function LevelMeter({stream, onQuietChange}: {stream: MediaStream; onQuietChange?: (quiet: boolean) => void}) {
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const quietCb = useRef(onQuietChange);
  quietCb.current = onQuietChange;

  useEffect(() => {
    const Ctx = window.AudioContext ?? (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    let quietSince: number | null = null;
    let quiet = false;
    let last = 0;
    let raf = 0;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 110) return;
      last = now;
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      // Логарифмическая шкала: тихая речь тоже видна.
      const level = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 60) / 50));
      setLevels((l) => [...l.slice(1), level]);
      if (rms < QUIET) {
        quietSince ??= now;
        if (!quiet && now - quietSince > QUIET_MS) {
          quiet = true;
          quietCb.current?.(true);
        }
      } else {
        quietSince = null;
        if (quiet) {
          quiet = false;
          quietCb.current?.(false);
        }
      }
    };
    raf = requestAnimationFrame(tick);
    void ctx.resume().catch(() => undefined);
    return () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      void ctx.close().catch(() => undefined);
    };
  }, [stream]);

  return (
    <div aria-label="Уровень звука с микрофона" className="flex h-14 w-full max-w-sm items-center justify-center gap-[3px]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((levels.at(-1) ?? 0) * 100)}>
      {levels.map((v, i) => (
        <span
          key={i}
          className={`w-1.5 rounded-full transition-[height] duration-100 ease-out ${v > 0.08 ? "bg-accent" : "bg-default"}`}
          style={{height: `${Math.max(8, v * 100)}%`, opacity: 0.45 + (i / BARS) * 0.55}}
        />
      ))}
    </div>
  );
}
