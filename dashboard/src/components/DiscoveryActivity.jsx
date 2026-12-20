import {
  AudioLines,
  CheckCircle2,
  AlertCircle,
  Clock,
  Cpu,
  Eye,
  FolderOpen,
  Film,
  Inbox,
  Loader2,
  Pause,
  Play,
  RotateCw,
  SlidersHorizontal,
} from "lucide-react";

function MediaScan({ speech }) {
  const Icon = speech ? AudioLines : Film;
  return (
    <div className="nc-scan" aria-hidden="true">
      <div>
        <Icon size={42} strokeWidth={1.4} />
      </div>
    </div>
  );
}

function Task({
  task,
  position,
  stale,
  analysisLabel,
  onResults,
  onReport,
  act,
  busy,
}) {
  const { item, spec, state } = task;
  const split = item.key.lastIndexOf("/");
  const name = item.key.slice(split + 1);
  const folder = split < 0 ? "/" : item.key.slice(0, split);
  const count = task.clips?.length || 0;
  const running = state === "running";
  const waiting = state === "queued";
  const done = state === "done";
  const speech = spec.mode === "transcript";
  const Mode = speech ? AudioLines : Eye;
  const size =
    item.size >= 1073741824
      ? (item.size / 1073741824).toFixed(1) + " GB"
      : (item.size / 1048576).toFixed(1) + " MB";
  return (
    <article className="nc-task" data-state={state} data-stale={stale}>
      {running ? (
        <MediaScan speech={speech} />
      ) : (
        <span className="nc-task-icon" aria-hidden="true">
          {waiting ? (
            position
          ) : done ? (
            <CheckCircle2 size={20} />
          ) : (
            <AlertCircle size={20} />
          )}
        </span>
      )}
      <div className="nc-task-body">
        {running && (
          <div className="nc-task-state">
            {stale ? (
              <>
                <AlertCircle size={16} />
                Sin actualizar
              </>
            ) : (
              <>
                <Loader2 className="nc-spin" size={16} />
                Analizando
              </>
            )}
          </div>
        )}
        <h3 title={item.key}>{name}</h3>
        <p className="nc-task-path">
          <FolderOpen size={14} />
          <span title={folder}>{folder}</span>
          {item.size > 0 && <span>· {size}</span>}
        </p>
        {running && !stale && (
          <div
            className="nc-track"
            role="progressbar"
            aria-label={"Analizando " + name}
          />
        )}
        <div className="nc-task-meta">
          <span>
            <Mode size={15} />
            {speech ? "Transcripción" : "Visión"}
          </span>
          <span>
            <SlidersHorizontal size={14} />
            {spec.profile}
          </span>
          <span>
            <Cpu size={15} />
            {analysisLabel(spec)}
          </span>
        </div>
        {!waiting && !done && !running && (
          <p className="nc-task-error">
            {state === "credentials"
              ? "Vuelve a conectar el proveedor."
              : "No se pudo completar el análisis."}{" "}
            {task.error ===
            "Analysis failed. Check media, model and provider settings."
              ? "Comprueba el archivo, el modelo y la conexión con el proveedor."
              : task.error}
          </p>
        )}
      </div>
      {done && (
        <div className="nc-row">
          {spec.options?.["X-AI-Correction-Model"] && (
            <button onClick={() => onReport(task.id)}>Ver correcciones</button>
          )}
          {count ? (
            <button onClick={() => onResults(task)}>
              <Inbox size={16} />
              {count === 1 ? "1 momento" : count + " momentos"}
            </button>
          ) : (
            <small>Sin momentos</small>
          )}
        </div>
      )}
      {!running && !waiting && !done && (
        <button
          disabled={busy}
          onClick={() => act({ action: "retry", id: task.id })}
        >
          Reintentar
        </button>
      )}
    </article>
  );
}

export default function DiscoveryActivity({
  queue,
  synced,
  stale,
  notice,
  reload,
  root,
  explore,
  ...actions
}) {
  const { tasks = [], watches = [], paused } = queue;
  const active = tasks?.filter((t) => t.state === "running") || [];
  const waiting = tasks?.filter((t) => t.state === "queued") || [];
  const attention =
    tasks
      ?.filter((t) => ["failed", "credentials"].includes(t.state))
      .reverse() || [];
  const done = tasks?.filter((t) => t.state === "done").reverse() || [];
  const pauseLabel = paused
    ? "Reanudar"
    : active.length
      ? "Pausar después del actual"
      : "Pausar cola";
  const PauseIcon = paused ? Play : Pause;
  const timestamp = synced?.toLocaleTimeString("es-ES");
  return (
    <section className="nc-stack nc-activity">
      <header className="nc-row">
        <div>
          <h2>Cola de análisis</h2>
          <div
            className="nc-sync"
            aria-live={stale || notice ? "polite" : "off"}
          >
            {stale ? (
              "Sin conexión con la cola. Reintentando…"
            ) : notice ? (
              <>
                <CheckCircle2 size={14} />
                {notice}
              </>
            ) : synced ? (
              <>
                <span />
                Actualizado a las {timestamp}
              </>
            ) : (
              "Consultando la cola…"
            )}
          </div>
        </div>
        <div className="nc-row">
          <button
            aria-label="Actualizar cola"
            title="Actualizar cola"
            onClick={() => reload()}
          >
            <RotateCw size={16} />
          </button>
          <button
            disabled={!synced || stale || actions.busy}
            onClick={() => actions.act({ action: "pause" })}
          >
            <PauseIcon size={15} />
            {pauseLabel}
          </button>
        </div>
      </header>
      {paused && (
        <p className="nc-paused">
          {active.length
            ? "El análisis actual terminará antes de pausar la cola."
            : "Cola en pausa. Reanuda para procesar los vídeos pendientes."}
        </p>
      )}
      {!synced && !stale && (
        <div className="nc-queue-loading" aria-hidden="true" />
      )}
      {!!active.length && (
        <div className="nc-now">
          {active.map((task) => (
            <Task key={task.id} task={task} stale={stale} {...actions} />
          ))}
          <p>
            <Inbox size={16} />{" "}
            {stale
              ? "Se muestra el último estado conocido."
              : "Puedes seguir explorando. Los momentos aparecerán en Bandeja."}
          </p>
        </div>
      )}
      {synced && !tasks?.length && (
        <div className="nc-empty">
          <Clock size={29} />
          <strong>No hay vídeos en cola.</strong>
          <button onClick={explore}>Explorar archivos</button>
        </div>
      )}
      {[
        [paused ? "En pausa" : "En espera", waiting],
        ["Necesitan atención", attention],
        ["Finalizados", done],
      ].map(
        ([label, rows]) =>
          rows.length > 0 && (
            <section key={label} className="nc-queue-group">
              <h3>
                {label} <small>{rows.length}</small>
              </h3>
              {rows.map((task, i) => (
                <Task key={task.id} task={task} position={i + 1} {...actions} />
              ))}
            </section>
          ),
      )}
      {watches?.map((w) => (
        <div className="nc-row nc-note" key={w.id}>
          Vigilando /{root}/{w.spec.dir} · {w.spec.profile} ·{" "}
          {actions.analysisLabel(w.spec)} {w.error}
          <button
            disabled={actions.busy}
            onClick={() => actions.act({ action: "unwatch", id: w.id })}
          >
            Dejar de vigilar
          </button>
        </div>
      ))}
    </section>
  );
}
