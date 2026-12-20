import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeftToLine,
  ArrowRightToLine,
  Bookmark,
  Check,
  ChevronRight,
  Film,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  WifiOff,
  X,
} from "lucide-react";
import { formatClock } from "./local-editor/localEditorExport";
import { buildProjectPath } from "../routing";

// Use the editor's non-drop timecode convention. Count frames at the
// source rate, but use the nominal integer rate for the FF column.
function timecode(frame, fps) {
  return formatClock((frame * 1000) / fps, fps);
}

function frameNumber(text, fps) {
  const nominal = Math.max(1, Math.round(fps));
  if (!/^\d{2,}:\d{2}:\d{2}:\d{2,}$/.test(text)) return null;
  const [h, m, s, f] = text.split(":").map(Number);
  if (m >= 60 || s >= 60 || f >= nominal) return null;
  const seconds = (h * 60 + m) * 60 + s;
  if (fps < 1) {
    const index = Math.round(seconds * fps);
    return timecode(index, fps) === text ? index : null;
  }
  return seconds * nominal + f;
}

function Boundary({ label, value, set, fps, low, high, seek }) {
  const frame = frameNumber(value, fps);
  const invalid = frame === null || frame < low || frame > high;
  function nudge(delta) {
    const next = frame + delta;
    if (frame === null || next < low || next > high) return;
    set(timecode(next, fps));
    seek(next / fps);
  }
  return (
    <div className="nc-boundary">
      <span>{label}</span>
      <div>
        <button
          aria-label={label + " menos un fotograma"}
          title="Retroceder un fotograma"
          disabled={frame === null || frame <= low || frame - 1 > high}
          onClick={() => nudge(-1)}
        >
          <Minus size={14} />
        </button>
        <input
          type="text"
          aria-label={label}
          aria-invalid={invalid}
          title="HH:MM:SS:FF · ↑ y ↓ para ajustar un fotograma"
          spellCheck={false}
          value={value}
          onChange={(event) => set(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              nudge(event.key === "ArrowUp" ? 1 : -1);
            } else if (event.key === "Enter" && !invalid) seek(frame / fps);
          }}
        />
        <button
          aria-label={label + " más un fotograma"}
          title="Avanzar un fotograma"
          disabled={frame === null || frame >= high || frame + 1 < low}
          onClick={() => nudge(1)}
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}

function Review({ task, clip, index, src, fps, act, busy, runLabel }) {
  const master = Math.round(task.duration * fps);
  const originalStart = Math.round(clip.start * fps);
  const originalEnd = Math.round(clip.end * fps);
  const [start, setStart] = useState(() => timecode(originalStart, fps));
  const [end, setEnd] = useState(() => timecode(originalEnd, fps));
  const a = frameNumber(start, fps),
    b = frameNumber(end, fps);
  const valid = a !== null && b !== null && a < b && b <= master;
  const changed = a !== originalStart || b !== originalEnd;
  const seconds = (frame) => (frame === master ? task.duration : frame / fps);
  const video = useRef(null);
  const position = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  function seek(t) {
    const el = video.current;
    el.pause();
    el.currentTime = Math.min(t, task.duration);
  }
  const updateClock = useCallback(() => {
    position.current.textContent = timecode(
      Math.round(video.current.currentTime * fps),
      fps,
    );
  }, [fps]);
  useEffect(() => {
    const el = video.current;
    if (!playing) return;
    if (!valid) {
      el.pause();
      return;
    }
    let raf;
    const stop = b === master ? task.duration : b / fps;
    function tick() {
      if (el.paused) return;
      if (!el.seeking && el.currentTime >= stop) {
        el.pause();
        el.currentTime = stop;
      } else raf = requestAnimationFrame(tick);
      updateClock();
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, valid, b, master, task.duration, fps, updateClock]);
  function mark(set) {
    video.current.pause();
    set(
      timecode(
        Math.min(master, Math.round(video.current.currentTime * fps)),
        fps,
      ),
    );
  }
  function review(state) {
    video.current.pause();
    act({
      action: "review",
      id: task.id,
      index,
      state,
      start: seconds(a),
      end: seconds(b),
    });
  }
  return (
    <article className="nc-review">
      <div className="nc-monitor">
        <video
          ref={video}
          controls
          playsInline
          preload="metadata"
          src={src + "#t=" + seconds(originalStart)}
          onLoadedMetadata={() => setReady(true)}
          onSeeked={updateClock}
          onTimeUpdate={(event) => {
            const el = event.currentTarget;
            if (
              valid &&
              !el.paused &&
              !el.seeking &&
              el.currentTime >= seconds(b)
            ) {
              el.pause();
              el.currentTime = seconds(b);
            }
          }}
          onPlay={(event) => {
            const el = event.currentTarget;
            if (!valid) {
              el.pause();
              return;
            }
            if (el.currentTime >= seconds(b) || el.currentTime < seconds(a))
              el.currentTime = seconds(a);
            setPlaying(true);
          }}
          onPause={() => setPlaying(false)}
        />
        <div className="nc-monitor-tools">
          <span ref={position} title="Posición actual">
            {timecode(originalStart, fps)}
          </span>
          <button
            disabled={!ready}
            onClick={() => mark(setStart)}
            title="Usar la posición actual como inicio"
          >
            <ArrowLeftToLine size={14} />
            Fijar inicio
          </button>
          <button
            disabled={!ready}
            onClick={() => mark(setEnd)}
            title="Usar la posición actual como fin"
          >
            Fijar fin
            <ArrowRightToLine size={14} />
          </button>
        </div>
      </div>
      <div className="nc-cut">
        {runLabel && <small>{runLabel(task.spec)}</small>}
        <div className="nc-cut-title">
          <h3>{clip.title}</h3>
          <strong>
            {clip.score}
            <small>/100</small>
          </strong>
        </div>
        <p>{clip.reason}</p>
        {clip.hook && (
          <details className="nc-hook">
            <summary>Gancho sugerido</summary>
            <p>{clip.hook}</p>
          </details>
        )}
        <div className="nc-trim">
          <Boundary
            label="Inicio"
            value={start}
            set={setStart}
            fps={fps}
            low={0}
            high={(b ?? master) - 1}
            seek={seek}
          />
          <Boundary
            label="Fin"
            value={end}
            set={setEnd}
            fps={fps}
            low={(a ?? 0) + 1}
            high={master}
            seek={seek}
          />
          <button
            disabled={!valid}
            className="nc-audition"
            onClick={() => {
              const el = video.current;
              if (!el.paused) {
                el.pause();
                return;
              }
              setError("");
              el.currentTime = seconds(a);
              el.play()?.catch((e) => {
                if (e.name !== "AbortError")
                  setError("No se pudo reproducir el corte.");
              });
            }}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}{" "}
            {playing ? "Pausar" : "Probar corte"}
          </button>
        </div>
        <div className="nc-cut-span">
          {valid ? (
            <small>
              Duración <b>{timecode(b - a, fps)}</b>
            </small>
          ) : (
            <small role="alert">
              Usa HH:MM:SS:FF. El inicio debe ser anterior al fin y ambos deben
              estar dentro del máster.
            </small>
          )}
          {changed && (
            <button
              onClick={() => {
                setStart(timecode(originalStart, fps));
                setEnd(timecode(originalEnd, fps));
                seek(seconds(originalStart));
              }}
            >
              <RotateCcw size={13} />
              Restablecer
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="nc-cut-actions">
          {clip.state === "approved" && !changed ? (
            <span className="nc-approved">
              <Check size={16} /> Aprobado
            </span>
          ) : (
            <button
              className="nc-primary"
              disabled={!valid || busy}
              onClick={() => review("approved")}
            >
              <Check size={16} />
              {clip.state === "approved" ? "Actualizar corte" : "Aprobar corte"}
            </button>
          )}
          {clip.state !== "approved" && (
            <button disabled={!valid || busy} onClick={() => review("saved")}>
              <Bookmark size={15} />
              Guardar
            </button>
          )}
          <button
            disabled={!valid || busy}
            onClick={() =>
              review(clip.state === "dismissed" ? "" : "dismissed")
            }
          >
            {clip.state === "dismissed" ? (
              <>
                <RotateCcw size={15} />
                Restaurar
              </>
            ) : (
              <>
                <X size={15} />
                Descartar
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

export function ProjectStatus({
  task,
  project,
  busy,
  act,
  showName,
  stale,
  children,
}) {
  if (!project || project.state === "empty") return null;
  const { count, state, job_id: jobId } = project;
  const file = task.item.key.split("/").pop();
  const failed = state === "failed";
  const ready = state === "ready" && jobId;
  const pending = !failed && !ready;
  const offline = pending && stale;
  const Icon = failed
    ? AlertCircle
    : ready
      ? Check
      : offline
        ? WifiOff
        : Loader2;
  const label = failed
    ? "No se pudo sincronizar el proyecto."
    : ready
      ? "Proyecto listo"
      : offline
        ? "Sin conexión. Reintentando…"
        : jobId || count === 0
          ? "Actualizando proyecto…"
          : "Creando proyecto…";
  return (
    <div
      className="nc-project-status"
      data-summary={!!showName}
      data-state={offline ? "offline" : state}
    >
      <span className="nc-project-icon" aria-hidden="true">
        <Icon
          size={showName ? 23 : 17}
          className={pending && !offline ? "nc-spin" : undefined}
        />
      </span>
      <div className="nc-project-copy" role="status" aria-atomic="true">
        <strong>{label}</strong>
        {showName && <span title={task.item.key}>{file}</span>}
        {count > 0 && (
          <span>
            {count === 1 ? "1 corte aprobado" : count + " cortes aprobados"}
          </span>
        )}
      </div>
      {children}
      {failed && (
        <button
          disabled={busy}
          onClick={() => act({ action: "retry-project", id: task.project_key })}
        >
          <RotateCcw size={15} /> Reintentar
        </button>
      )}
      {ready && (
        <a href={buildProjectPath(jobId) + "#app"}>
          Ver proyecto <ChevronRight size={15} />
        </a>
      )}
      {pending && !offline && (
        <div
          className="nc-track"
          role="progressbar"
          aria-label={label + " " + file}
        />
      )}
    </div>
  );
}

export default function SourceMoments({
  task,
  rows,
  api,
  groupTakes,
  analysisLabel,
  project,
  stale,
  ...props
}) {
  const [open, setOpen] = useState(true);
  const group = useRef(null);
  const [rate, setRate] = useState(null);

  const fps = task.fps || rate;
  useEffect(() => {
    if (!open || fps) return;
    const controller = new AbortController();
    api("?timing=" + encodeURIComponent(task.id), { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setRate(data.fps || -1);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRate(-1);
      });
    return () => controller.abort();
  }, [api, task.id, fps, open]);
  const file = task.item.key.split("/").pop();
  const runs = new Set(rows.map((row) => row.task.id)).size;
  const runLabel = (spec) => spec.profile + " · " + analysisLabel(spec);
  const reviewProps = { ...props, fps, runLabel: runs > 1 ? runLabel : null };
  return (
    <section ref={group} className="nc-source-group">
      <button
        className="nc-source-title"
        aria-expanded={open}
        title={task.item.key}
        onClick={() => {
          if (open)
            group.current.querySelectorAll("video").forEach((el) => {
              if (!el.paused) el.pause();
            });
          setOpen(!open);
        }}
      >
        <ChevronRight size={16} />
        <Film size={19} />
        <span>
          <strong>{file}</strong>
          <small>{runs > 1 ? runs + " análisis" : runLabel(task.spec)}</small>
        </span>
        {fps > 0 && (
          <span className="nc-master">
            <small>Máster · {Number(fps.toFixed(3))} fps</small>
            <b>{timecode(Math.round(task.duration * fps), fps)}</b>
          </span>
        )}
        <span className="nc-moment-count">
          {rows.length === 1 ? "1 momento" : rows.length + " momentos"}
        </span>
      </button>
      <ProjectStatus
        task={task}
        project={project}
        stale={stale}
        busy={props.busy}
        act={props.act}
      />
      <div hidden={!open}>
        {fps > 0 ? (
          groupTakes(rows).map(([best, ...others]) => (
            <div key={best.task.id + "-" + best.index}>
              <Review {...reviewProps} {...best} />
              {others.length > 0 && (
                <details className="nc-similar">
                  <summary>Ver tomas similares ({others.length})</summary>
                  {others.map((row) => (
                    <Review
                      key={row.task.id + "-" + row.index}
                      {...reviewProps}
                      {...row}
                    />
                  ))}
                </details>
              )}
            </div>
          ))
        ) : fps === -1 ? (
          <div className="nc-row nc-probing">
            No se pudo leer la frecuencia de fotogramas.{" "}
            <button
              onClick={() => {
                setRate(null);
              }}
            >
              Reintentar
            </button>
          </div>
        ) : (
          <p className="nc-probing" role="status">
            Leyendo la frecuencia de fotogramas…
          </p>
        )}
      </div>
    </section>
  );
}
