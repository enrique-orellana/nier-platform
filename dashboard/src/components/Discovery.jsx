import { useState, useEffect, useRef, useCallback } from "react";
import {
  Folder,
  Search,
  Film,
  ChevronDown,
  SlidersHorizontal,
  CheckSquare,
  Square,
  Settings2,
  FolderOpen,
  Eye,
  AudioLines,
  LayoutGrid,
  List,
  Play,
  RotateCw,
  ChevronRight,
  Cloud,
  Star,
  X,
  ScanLine,
  Inbox,
  Clock,
} from "lucide-react";
import { getApiUrl } from "../config";
import "./discovery.css";

const base = "/api/discovery";
const providers = {
  ollama: "Ollama",
  "openai-codex": "OpenAI Codex (ChatGPT)",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  lmstudio: "LM Studio",
};
const keyHeaders = { gemini: "X-Gemini-Key", openrouter: "X-AI-Api-Key" };
function analysisLabel(spec) {
  if (spec.mode !== "vision") return spec.mode;
  const opts = spec.options || {};
  return [
    providers[opts["X-AI-Provider"] || "ollama"],
    opts["X-AI-Vision-Model"] || opts["X-Clip-Ollama-Model"],
  ]
    .filter(Boolean)
    .join(" · ");
}
const profiles = {
  "Art House BTS":
    "Busca reacciones espontáneas, errores divertidos, animales y momentos inesperados de rodaje. Evita preparativos repetitivos.",
  Bloopers:
    "Encuentra risas, fallos y rupturas de personaje con un remate claro.",
  "Cine y B-roll":
    "Busca encuadres limpios, luz, movimiento y planos de recurso que funcionen sin diálogo.",
  Entrevistas:
    "Encuentra historias, frases memorables y respuestas completas que se entiendan por sí solas.",
  Personalizado: "",
};
const status = {
  queued: "En cola",
  running: "Analizando",
  done: "Analizado",
  failed: "Error",
  credentials: "Reconectar",
  approved: "Aprobado",
  dismissed: "Descartado",
  saved: "Guardado",
};
const fileName = (key) => key.split("/").pop();
const clock = (t) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const preview = (bucket, key) =>
  getApiUrl(base + "/preview?" + new URLSearchParams({ bucket, key }));
async function api(suffix = "", options = {}) {
  const response = await fetch(getApiUrl(base + suffix), options);
  const data = await response.json();
  if (!response.ok)
    throw Error(data.detail || "No se pudo completar la operación");
  return data;
}
function Thumb({ src }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span className="nc-thumb" ref={ref}>
      {visible && (
        <video
          muted
          playsInline
          src={src + "#t=0.15"}
          preload="metadata"
          onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)}
        />
      )}
      <Play size={18} />
      {seconds > 0 && Number.isFinite(seconds) && (
        <small>{clock(seconds)}</small>
      )}
    </span>
  );
}
function groupTakes(rows) {
  const groups = [];
  for (const row of rows) {
    const sig = row.clip.signature;
    const group =
      sig &&
      groups.find((g) => {
        const ref = g[0].clip.signature;
        if (!ref || sig.length !== ref.length) return false;
        let diff = 0;
        for (let i = 0; i < sig.length; i++) {
          diff += [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4][
            parseInt(sig[i], 16) ^ parseInt(ref[i], 16)
          ];
          if (diff > 22) return false;
        }
        return true;
      });
    if (group) group.push(row);
    else groups.push([row]);
  }
  return groups;
}
function Review({ task, clip, index, bucket, act, onProcess }) {
  const [a, start] = useState(clip.start),
    [b, end] = useState(clip.end);
  const video = useRef(null);
  const valid =
    a !== "" && b !== "" && +a >= 0 && +a < +b && +b <= task.duration;
  const review = (state) =>
    act({ action: "review", id: task.id, index, state, start: +a, end: +b });
  return (
    <article className="nc-review">
      <video
        ref={video}
        controls
        playsInline
        preload="metadata"
        src={preview(bucket, task.item.key) + "#t=" + clip.start}
        onPlay={(e) => {
          if (e.target.currentTime >= +b - 0.05 || e.target.currentTime < +a)
            e.target.currentTime = +a;
        }}
        onTimeUpdate={(e) => {
          if (!e.target.paused && e.target.currentTime >= +b) e.target.pause();
        }}
      />
      <div className="nc-stack">
        <div className="nc-row">
          <strong className="nc-accent">{clip.score}/100</strong>
          <small>
            {task.spec.profile} · {status[clip.state] || "Por revisar"}
          </small>
        </div>
        <h3>{clip.title}</h3>
        <p>{clip.reason}</p>
        {clip.hook && <blockquote>{clip.hook}</blockquote>}
        <small>
          {task.item.key} · {clock(task.duration)}
        </small>
        <div className="nc-row">
          {[
            [a, start, "Inicio"],
            [b, end, "Fin"],
          ].map(([value, set, label]) => (
            <label key={label}>
              {label} (s)
              <input
                type="number"
                step=".1"
                min="0"
                max={task.duration}
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </label>
          ))}
          <button
            disabled={!valid}
            onClick={() => {
              video.current.currentTime = +a;
              video.current.play();
            }}
          >
            Probar corte
          </button>
        </div>
        <div className="nc-row">
          {clip.state === "approved" && +a === clip.start && +b === clip.end ? (
            <button
              className="nc-primary"
              onClick={() =>
                onProcess({
                  type: "object-storage",
                  payload: { key: task.item.key, bucket },
                  discoveryId: task.id,
                  discoveryIndex: index,
                  acknowledged: true,
                  clipCount: 1,
                })
              }
            >
              Crear proyecto
            </button>
          ) : (
            <button
              className="nc-primary"
              disabled={!valid}
              onClick={() => review("approved")}
            >
              Aprobar corte
            </button>
          )}
          <button disabled={!valid} onClick={() => review("saved")}>
            Guardar
          </button>
          <button
            disabled={!valid}
            onClick={() =>
              review(clip.state === "dismissed" ? "" : "dismissed")
            }
          >
            {clip.state === "dismissed" ? "Restaurar" : "Descartar"}
          </button>
        </div>
      </div>
    </article>
  );
}
export default function Discovery({
  getHeaders,
  model,
  origin,
  codexConnected,
  codexModels = {},
  ollamaModels = [],
  studioModels = [],
  studioUrl,
  settingsProvider,
  settingsModel,
  error,
  onSettings,
  onProcess,
}) {
  const [only, setOnly] = useState("");
  const [tab, show] = useState("Explorer");
  const [dir, change] = useState(
    () => sessionStorage.getItem("discovery-dir") || "",
  );
  const [listing, list] = useState({ items: [] });
  const [queue, update] = useState({});
  const [tick, refresh] = useState(0);
  const [loading, wait] = useState(false);
  const [message, notify] = useState("");
  const [busy, lock] = useState(false);
  const [selected, select] = useState([]);
  const [category, categorize] = useState("");
  const [filter, search] = useState("");
  const [state, filterState] = useState("");
  const [grid, toggle] = useState(true);
  const [playing, play] = useState("");
  const [favorites, bookmark] = useState(() =>
    JSON.parse(localStorage.getItem("discovery-stars") || "[]"),
  );
  const [scope, setScope] = useState("folder");
  const [provider, chooseProvider] = useState(() => {
    const saved = localStorage.getItem("discovery-provider");
    return Object.hasOwn(providers, saved) ? saved : "ollama";
  });
  const [models, setModels] = useState({});
  const [keys, setKeys] = useState({});
  const [studioOrigin, setStudioOrigin] = useState(
    studioUrl || "http://host.docker.internal:1234",
  );
  const isCodex = provider === "openai-codex";
  const suggestions =
    (isCodex
      ? codexModels.models
      : provider === "ollama"
        ? ollamaModels
        : provider === "lmstudio"
          ? studioModels
          : []) || [];
  const configured =
    provider === settingsProvider && settingsModel !== "auto"
      ? settingsModel
      : "";
  const defaults = {
    ollama: model,
    "openai-codex":
      configured || codexModels.defaultModel || codexModels.models?.[0]?.id,
    openrouter: configured || "openai/gpt-4o-mini",
    gemini: configured || "gemini-2.5-flash",
    lmstudio: configured || studioModels?.[0]?.id,
  };
  const visionModel =
    models[provider] ??
    localStorage.getItem("discovery-model-" + provider) ??
    defaults[provider] ??
    "";
  function chooseModel(value) {
    setModels({ ...models, [provider]: value });
    if (value.trim())
      localStorage.setItem("discovery-model-" + provider, value.trim());
    else localStorage.removeItem("discovery-model-" + provider);
  }
  const visionKey = (name) => keys[name] ?? "";
  const [folderError, setFolderError] = useState("");
  const [rights, confirm] = useState(false);
  const [spec, set] = useState({
    mode: "vision",
    profile: "Art House BTS",
    prompt: profiles["Art House BTS"],
    min: 3,
    max: 30,
    limit: 3,
    recursive: false,
  });
  const anchor = useRef(null);
  const analysisPanel = useRef(null);
  const patch = (values) => set((prev) => ({ ...prev, ...values }));
  const { root, bucket, items } = listing;
  const tasks = queue.tasks || [];
  const watches = queue.watches || [];
  const load = useCallback(async () => {
    try {
      update(await api());
    } catch (e) {
      notify(e.message);
    }
  }, []);
  useEffect(() => {
    if (error) return;
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load, error]);
  useEffect(() => {
    if (error) return;
    const c = new AbortController();
    wait(true);
    setFolderError("");
    list((prev) => ({ ...prev, items: [] }));
    api("?dir=" + encodeURIComponent(dir), { signal: c.signal })
      .then((data) => {
        if (!c.signal.aborted) {
          list({ ...data, items: data.items || [] });
          sessionStorage.setItem("discovery-dir", dir);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setFolderError(e.message || "No se pudo abrir la carpeta.");
        }
      })
      .finally(() => {
        if (!c.signal.aborted) wait(false);
      });
    return () => c.abort();
  }, [dir, tick, error]);
  if (error) return <p className="p-8">{error}</p>;
  async function act(data) {
    if (busy) return;
    lock(true);
    notify("");
    try {
      const headers = { "Content-Type": "application/json" };
      const retrySpec =
        data.action === "retry"
          ? tasks.find((t) => t.id === data.id)?.spec
          : null;
      if (retrySpec?.mode === "vision") {
        const original = retrySpec.options?.["X-AI-Provider"];
        if (keyHeaders[original]) {
          if (!visionKey(original).trim())
            throw new Error(
              "Introduce la clave de " +
                providers[original] +
                " en Explorer y vuelve a intentarlo.",
            );
          headers["X-AI-Provider"] = original;
          headers[keyHeaders[original]] = visionKey(original).trim();
        }
      } else if (data.spec?.mode === "vision") {
        headers["X-AI-Provider"] = provider;
        if (provider === "ollama") {
          headers["X-Clip-Ollama-Base-Url"] = origin;
          headers["X-Clip-Ollama-Model"] = visionModel.trim();
        } else {
          headers["X-AI-Vision-Model"] = visionModel.trim();
          if (provider === "lmstudio")
            headers["X-AI-Base-Url"] = studioOrigin.trim();
          if (keyHeaders[provider])
            headers[keyHeaders[provider]] = visionKey(provider).trim();
        }
      } else if (data.spec || data.action === "retry")
        Object.assign(
          headers,
          getHeaders(null, { requiresRemoteTranscription: true }),
        );
      const res = await api("", {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      });
      if (data.spec) {
        notify(
          data.action === "watch"
            ? "Seguimiento activado. Se comprobará la estabilidad de cada archivo."
            : res.added +
                " vídeos nuevos en cola. Se omiten los ya registrados.",
        );
        show("Actividad");
        select([]);
        setScope("folder");
      }
      await load();
    } catch (e) {
      notify(e.message);
    } finally {
      lock(false);
    }
  }
  const navigate = (key) => {
    if (key !== dir) confirm(false);
    change(key);
    categorize("");
    search("");
    anchor.current = null;
    notify("");
  };
  const latest = new Map(tasks.map((t) => [t.item.key, t]));
  function taskFor(item) {
    const t = latest.get(item.key);
    return t &&
      t.item.etag === item.etag &&
      t.item.modified === item.modified &&
      t.item.size === item.size
      ? t
      : null;
  }
  const visible = items.filter((item) => {
    if (!fileName(item.key).toLowerCase().includes(filter.toLowerCase()))
      return false;
    if (!category || item.folder) return true;
    const t = taskFor(item);
    switch (category) {
      case "new":
        return !t;
      case "short":
        return t?.duration > 0 && t.duration < 60;
      case "long":
        return t?.duration >= 60;
      case "portrait":
        return t?.height > t?.width;
      case "landscape":
        return t?.height < t?.width;
      default:
        return t?.state === category;
    }
  });
  const folders = visible.filter((f) => f.folder);
  const files = visible.filter((f) => !f.folder);
  const videos = files.map((f) => f.key);
  const totalVideos = items.filter((f) => !f.folder).length;
  const emptySource =
    scope === "folder" &&
    !totalVideos &&
    (!spec.recursive || !items.some((f) => f.folder));
  const invalidLimits =
    ![spec.min, spec.max, spec.limit].every(Number.isInteger) ||
    spec.min < 1 ||
    spec.max < spec.min ||
    spec.max > 300 ||
    spec.limit < 1 ||
    spec.limit > 15;
  const missingSelection = scope === "selection" && !selected.length;
  const resetFilters = () => {
    search("");
    categorize("");
  };
  function pick(key, shift) {
    const i = videos.indexOf(key),
      j = videos.indexOf(anchor.current);
    if (shift && j >= 0)
      select([
        ...new Set([
          ...selected,
          ...videos.slice(Math.min(i, j), Math.max(i, j) + 1),
        ]),
      ]);
    else
      select(
        selected.includes(key)
          ? selected.filter((v) => v !== key)
          : [...selected, key],
      );
    confirm(false);
    anchor.current = key;
    setScope(
      selected.length === 1 && selected[0] === key && !(shift && j >= 0)
        ? "folder"
        : "selection",
    );
  }
  const inbox = tasks
    .flatMap((task) =>
      (task.clips || []).map((clip, index) => ({ task, clip, index })),
    )
    .sort((a, b) => b.clip.score - a.clip.score);
  const groups =
    tab === "Bandeja"
      ? groupTakes(
          inbox.filter(
            (x) => x.clip.state === state && (!only || x.task.id === only),
          ),
        )
      : [];
  const pending = inbox.filter((x) => !x.clip.state).length;
  const busyTasks = tasks.filter((t) =>
    ["running", "queued"].includes(t.state),
  ).length;
  const disabled =
    busy ||
    !rights ||
    !bucket ||
    loading ||
    missingSelection ||
    !!folderError ||
    emptySource ||
    (spec.mode === "vision" &&
      (!visionModel.trim() ||
        (isCodex &&
          (!codexConnected ||
            (suggestions.length > 0 &&
              !suggestions.some((m) => m.id === visionModel)))) ||
        (keyHeaders[provider] && !visionKey(provider).trim()) ||
        (provider === "lmstudio" && !studioOrigin.trim()))) ||
    invalidLimits;
  return (
    <section className="nc">
      <header className="nc-row">
        <Cloud size={29} className="nc-accent" />
        <h1>Nextcloud</h1>
        <nav aria-label="Discovery" className="nc-row">
          {[
            ["Explorer", ScanLine, null],
            ["Bandeja", Inbox, pending],
            ["Actividad", Clock, busyTasks],
          ].map(([name, Icon, count]) => (
            <button
              key={name}
              aria-pressed={tab === name}
              onClick={() => {
                setOnly("");
                show(name);
              }}
            >
              <Icon size={16} />
              {name}
              {count > 0 && <b>{count}</b>}
            </button>
          ))}
        </nav>
      </header>
      {(queue.problem || message) && (
        <div role="status" className="nc-note nc-row">
          {queue.problem || message}
          <button aria-label="Cerrar aviso" onClick={() => notify("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {tab === "Explorer" && (
        <div className="nc-work">
          <div className="nc-stack nc-library">
            <button
              className="nc-jump"
              onClick={() => {
                analysisPanel.current.focus({ preventScroll: true });
                analysisPanel.current.scrollIntoView({ block: "start" });
              }}
            >
              <ScanLine size={16} />
              Configurar análisis{" "}
              {selected.length > 0 &&
                scope === "selection" &&
                "(" + selected.length + ")"}
              <ChevronDown size={16} />
            </button>
            <div className="nc-row nc-path">
              <button onClick={() => navigate("")}>
                <FolderOpen size={19} />
                {root || "Inicio"}
              </button>
              {dir &&
                dir.split("/").map((part, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      navigate(
                        dir
                          .split("/")
                          .slice(0, i + 1)
                          .join("/"),
                      )
                    }
                  >
                    <ChevronRight size={13} />
                    {part}
                  </button>
                ))}
              <button
                className="nc-star"
                aria-label="Favorito"
                aria-pressed={favorites.includes(dir)}
                title="Favorito"
                onClick={() => {
                  const next = favorites.includes(dir)
                    ? favorites.filter((x) => x !== dir)
                    : [...favorites, dir];
                  bookmark(next);
                  localStorage.setItem("discovery-stars", JSON.stringify(next));
                }}
              >
                <Star
                  size={15}
                  fill={favorites.includes(dir) ? "currentColor" : "none"}
                />
              </button>
              <button
                aria-label="Actualizar"
                title="Actualizar"
                onClick={() => refresh(tick + 1)}
              >
                <RotateCw size={15} />
              </button>
            </div>
            {favorites.length > 0 && (
              <div className="nc-row">
                {favorites.map((x) => (
                  <button key={x} title={x} onClick={() => navigate(x)}>
                    ★ {fileName(x) || root}
                  </button>
                ))}
              </div>
            )}
            <div className="nc-row nc-tools">
              <div className="nc-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Buscar en esta carpeta"
                  placeholder="Buscar aquí o pegar enlace de Nextcloud"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                  onPaste={(e) => {
                    try {
                      const url = new URL(e.clipboardData.getData("text"));
                      const value = url.searchParams
                        .get("dir")
                        ?.replace(/^\/+|\/+$/g, "");
                      if (value === undefined) return;
                      e.preventDefault();
                      if (value !== root && !value.startsWith(root + "/"))
                        notify("El enlace está fuera de /" + root);
                      else navigate(value.slice(root.length + 1));
                    } catch {
                      return;
                    }
                  }}
                />
              </div>
              <select
                aria-label="Filtrar vídeos"
                value={category}
                onChange={(e) => categorize(e.target.value)}
              >
                <option value="">Todos los vídeos</option>
                <option value="new">Nuevos</option>
                <option value="done">Analizados</option>
                <option value="failed">Con errores</option>
                <optgroup label="Vídeos analizados">
                  <option value="short">Menos de 1 min</option>
                  <option value="long">1 min o más</option>
                  <option value="portrait">Verticales</option>
                  <option value="landscape">Horizontales</option>
                </optgroup>
              </select>
              <div className="nc-toggle" role="group" aria-label="Vista">
                <button
                  aria-label="Cuadrícula"
                  title="Cuadrícula"
                  aria-pressed={grid}
                  onClick={() => toggle(true)}
                >
                  <LayoutGrid size={16} />
                </button>
                <button
                  aria-label="Lista"
                  title="Lista"
                  aria-pressed={!grid}
                  onClick={() => toggle(false)}
                >
                  <List size={16} />
                </button>
              </div>
            </div>
            {(selected.length > 0 || videos.length > 0) && (
              <div className="nc-row nc-bulk">
                <span>
                  {selected.length
                    ? selected.length + " en la selección"
                    : "Selecciona vídeos por nombre"}
                </span>
                {videos.some((key) => !selected.includes(key)) && (
                  <button
                    onClick={() => {
                      confirm(false);
                      select([...new Set([...selected, ...videos])]);
                      setScope("selection");
                    }}
                  >
                    Seleccionar visibles ({videos.length})
                  </button>
                )}
                {selected.length > 0 && (
                  <button
                    onClick={() => {
                      confirm(false);
                      select([]);
                      setScope("folder");
                    }}
                  >
                    Limpiar ({selected.length})
                  </button>
                )}
              </div>
            )}
            {loading ? (
              <p role="status">Cargando carpeta…</p>
            ) : folderError ? (
              <div className="nc-empty">
                <p role="alert">{folderError}</p>
                <button onClick={() => refresh(tick + 1)}>Reintentar</button>
              </div>
            ) : (
              <>
                {folders.length > 0 && (
                  <section>
                    <h2>
                      Carpetas <span>{folders.length}</span>
                    </h2>
                    <div className={grid ? "nc-folders" : "nc-folders nc-list"}>
                      {folders.map((item) => (
                        <button
                          key={item.key}
                          className="nc-folder"
                          onClick={() => navigate(item.key)}
                        >
                          <Folder size={28} strokeWidth={1.5} />
                          <span>{fileName(item.key)}</span>
                          <ChevronRight size={16} />
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                <section>
                  <h2>
                    Vídeos <span>{videos.length}</span>
                  </h2>
                  {!files.length ? (
                    <div className="nc-empty">
                      <Film size={26} strokeWidth={1.5} />
                      {filter || category ? (
                        <>
                          <strong>Sin vídeos coincidentes</strong>
                          <button onClick={resetFilters}>Quitar filtros</button>
                        </>
                      ) : (
                        <>
                          <strong>No hay vídeos en esta carpeta</strong>
                          <p>
                            {folders.length
                              ? "Abre una subcarpeta para ver sus vídeos o incluye las subcarpetas en el análisis."
                              : "Prueba con otra carpeta de Nextcloud."}
                          </p>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={grid ? "nc-grid" : "nc-stack"}>
                      {files.map((item) => {
                        const name = fileName(item.key);
                        const checked = selected.includes(item.key);
                        const task = taskFor(item);
                        return (
                          <div
                            key={item.key}
                            className={"nc-file " + (grid ? "" : "nc-line")}
                            data-selected={checked}
                          >
                            <button
                              className="nc-open"
                              title={"Reproducir " + name}
                              onClick={(e) =>
                                e.ctrlKey || e.shiftKey
                                  ? pick(item.key, e.shiftKey)
                                  : play(item.key)
                              }
                            >
                              <Thumb src={preview(bucket, item.key)} />
                            </button>
                            <button
                              className="nc-select"
                              aria-pressed={checked}
                              onClick={(e) => pick(item.key, e.shiftKey)}
                            >
                              <span>
                                {checked ? (
                                  <CheckSquare size={16} />
                                ) : (
                                  <Square size={16} />
                                )}{" "}
                                {name}
                              </span>
                              <small>
                                {(item.size / 1048576).toFixed(1)} MB ·{" "}
                                {task ? status[task.state] : "Nuevo"}
                              </small>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
          <aside
            ref={analysisPanel}
            tabIndex={-1}
            className="nc-stack"
            aria-label="Configurar análisis"
          >
            <h2>
              <ScanLine size={19} /> Descubrir momentos
            </h2>
            <div className="nc-options">
              <div className="nc-fields">
                <label>
                  Origen
                  <select
                    aria-label="Origen"
                    value={scope}
                    onChange={(e) => {
                      setScope(e.target.value);
                      confirm(false);
                    }}
                  >
                    <option value="selection" disabled={!selected.length}>
                      Selección ({selected.length})
                    </option>
                    <option value="folder">Carpeta actual</option>
                    <option value="watch">Vigilar carpeta</option>
                  </select>
                </label>
                {scope !== "selection" ? (
                  <>
                    <small>
                      {(filter || category) &&
                        "Carpeta completa, sin filtros · "}
                      /{root}
                      {dir && "/" + dir}
                      {scope === "watch"
                        ? " · existentes y nuevos, cada minuto"
                        : ""}
                    </small>
                    <label>
                      <input
                        type="checkbox"
                        checked={spec.recursive}
                        onChange={(e) => {
                          patch({ recursive: e.target.checked });
                          confirm(false);
                        }}
                      />{" "}
                      Incluir subcarpetas
                    </label>
                  </>
                ) : (
                  <details>
                    <summary>Ver selección</summary>
                    {selected.map((x) => (
                      <p key={x}>{x}</p>
                    ))}
                  </details>
                )}
              </div>
              <div className="nc-fields">
                <div className="nc-toggle nc-mode">
                  <button
                    aria-pressed={spec.mode === "vision"}
                    onClick={() => patch({ mode: "vision" })}
                  >
                    <Eye size={16} />
                    Visión
                  </button>
                  <button
                    aria-pressed={spec.mode === "transcript"}
                    onClick={() => patch({ mode: "transcript" })}
                  >
                    <AudioLines size={16} />
                    Transcripción
                  </button>
                </div>
                {spec.mode === "vision" ? (
                  <div className="nc-vision">
                    <label>
                      Proveedor visual
                      <select
                        value={provider}
                        onChange={(e) => {
                          chooseProvider(e.target.value);
                          localStorage.setItem(
                            "discovery-provider",
                            e.target.value,
                          );
                          confirm(false);
                        }}
                      >
                        {Object.entries(providers).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {provider === "lmstudio" && (
                      <label>
                        URL de LM Studio
                        <input
                          type="url"
                          value={studioOrigin}
                          onChange={(e) => setStudioOrigin(e.target.value)}
                        />
                      </label>
                    )}
                    <label>
                      Modelo visual
                      {isCodex && suggestions.length ? (
                        <select
                          value={visionModel}
                          onChange={(e) => chooseModel(e.target.value)}
                        >
                          {!suggestions.some((m) => m.id === visionModel) && (
                            <option value={visionModel} disabled>
                              Selecciona un modelo
                            </option>
                          )}
                          {suggestions.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label || m.id}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          key={provider}
                          list="nc-models"
                          placeholder="ID del modelo con visión"
                          value={visionModel}
                          onChange={(e) => chooseModel(e.target.value)}
                        />
                      )}
                    </label>
                    <datalist id="nc-models">
                      {suggestions.map((m) => (
                        <option key={m.id || m} value={m.id || m}>
                          {m.label || ""}
                        </option>
                      ))}
                    </datalist>
                    {keyHeaders[provider] && (
                      <label>
                        Clave de {providers[provider]} para Discovery
                        <input
                          key={provider}
                          type="password"
                          autoComplete="off"
                          placeholder="No se guardará en disco"
                          value={visionKey(provider)}
                          onChange={(e) =>
                            setKeys({ ...keys, [provider]: e.target.value })
                          }
                        />
                      </label>
                    )}
                    {provider === "ollama" ? (
                      <button className="nc-config" onClick={onSettings}>
                        <Settings2 size={14} /> Configurar Ollama
                      </button>
                    ) : isCodex && !codexConnected ? (
                      <button onClick={onSettings}>
                        Conectar ChatGPT en Ajustes
                      </button>
                    ) : (
                      <small>
                        Se enviarán fotogramas e instrucciones a{" "}
                        {providers[provider]}. Elige un modelo que admita
                        imágenes.{" "}
                        {provider !== "lmstudio" &&
                          "Puede consumir cuota o generar costes."}
                      </small>
                    )}
                  </div>
                ) : (
                  <small>
                    La transcripción usa el proveedor remoto configurado. Puede
                    generar costes.
                  </small>
                )}
              </div>
              <div className="nc-fields">
                <label>
                  Perfil editorial
                  <select
                    aria-label="Perfil"
                    value={spec.profile}
                    onChange={(e) =>
                      patch({
                        profile: e.target.value,
                        prompt: profiles[e.target.value],
                      })
                    }
                  >
                    {Object.keys(profiles).map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <details
                  className="nc-advanced"
                  onToggle={(e) => {
                    if (e.currentTarget.open)
                      e.currentTarget.scrollIntoView?.({ block: "nearest" });
                  }}
                >
                  <summary>
                    <SlidersHorizontal size={15} />
                    <span>
                      Instrucciones y duración
                      <small>
                        {spec.min}–{spec.max} s · Hasta {spec.limit}{" "}
                        {spec.limit === 1 ? "corte" : "cortes"} por vídeo
                      </small>
                    </span>
                    <ChevronDown size={16} />
                  </summary>

                  <label>
                    Qué buscar
                    <textarea
                      rows={4}
                      aria-label="Qué buscar"
                      maxLength={2000}
                      value={spec.prompt}
                      onChange={(e) => patch({ prompt: e.target.value })}
                    />
                  </label>
                  <div className="nc-limits">
                    {[
                      ["min", "Mín. (s)"],
                      ["max", "Máx. (s)"],
                      ["limit", "Por vídeo"],
                    ].map(([k, label]) => (
                      <label key={k}>
                        {label}
                        <input
                          type="number"
                          min="1"
                          max={k === "limit" ? 15 : 300}
                          value={spec[k]}
                          onChange={(e) =>
                            patch({ [k]: Number(e.target.value) })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            </div>
            <footer>
              {invalidLimits ? (
                <small role="alert">
                  Usa segundos enteros de 1 a 300, con el mínimo menor o igual
                  al máximo, y de 1 a 15 cortes.
                </small>
              ) : missingSelection ? (
                <small>Selecciona vídeos o cambia el origen.</small>
              ) : emptySource && !loading && !folderError ? (
                <small>
                  {items.length
                    ? "Sin vídeos en el origen seleccionado."
                    : "Elige una carpeta con vídeos."}
                </small>
              ) : spec.mode === "vision" && isCodex && !codexConnected ? (
                <small>Conecta ChatGPT en Ajustes.</small>
              ) : spec.mode === "vision" &&
                (!visionModel.trim() ||
                  (isCodex &&
                    suggestions.length > 0 &&
                    !suggestions.some((m) => m.id === visionModel))) ? (
                <small>Elige un modelo con visión.</small>
              ) : spec.mode === "vision" &&
                keyHeaders[provider] &&
                !visionKey(provider).trim() ? (
                <small>Introduce tu clave de {providers[provider]}.</small>
              ) : null}
              <label>
                <input
                  type="checkbox"
                  checked={rights}
                  onChange={(e) => confirm(e.target.checked)}
                />{" "}
                Tengo derechos para procesar este material.
              </label>
              <button
                className="nc-primary"
                disabled={disabled}
                onClick={() =>
                  act({
                    action: scope === "watch" ? "watch" : "scan",
                    keys: scope === "selection" ? selected : [],
                    spec: { ...spec, dir },
                    acknowledged: rights,
                  })
                }
              >
                {scope === "watch"
                  ? "Activar seguimiento"
                  : scope === "selection"
                    ? "Analizar selección"
                    : "Analizar carpeta"}
              </button>
            </footer>
          </aside>
        </div>
      )}
      {tab === "Bandeja" && (
        <div className="nc-stack">
          <div className="nc-row">
            <h2>Momentos por puntuación</h2>
            <select
              value={state}
              aria-label="Estado"
              onChange={(e) => filterState(e.target.value)}
            >
              <option value="">Por revisar</option>
              {["saved", "approved", "dismissed"].map((s) => (
                <option key={s} value={s}>
                  {status[s]}
                </option>
              ))}
            </select>
          </div>
          {only && (
            <button onClick={() => setOnly("")}>Ver todos los archivos</button>
          )}
          {!groups.length && <p>No hay momentos en esta vista.</p>}
          {groups.map(([best, ...others]) => (
            <div key={best.task.id + "-" + best.index} className="nc-stack">
              <Review
                {...best}
                act={act}
                bucket={bucket}
                onProcess={onProcess}
              />
              {others.length > 0 && (
                <details>
                  <summary>Ver tomas similares ({others.length})</summary>
                  {others.map((x) => (
                    <Review
                      key={x.task.id + "-" + x.index}
                      {...x}
                      act={act}
                      bucket={bucket}
                      onProcess={onProcess}
                    />
                  ))}
                </details>
              )}
            </div>
          ))}
        </div>
      )}
      {tab === "Actividad" && (
        <div className="nc-stack">
          <div className="nc-row">
            <h2>Cola de análisis</h2>
            <button onClick={() => act({ action: "pause" })}>
              {queue.paused ? "Reanudar" : "Pausar después del actual"}
            </button>
          </div>
          {watches.map((w) => (
            <div className="nc-row nc-note" key={w.id}>
              Vigilando /{root}/{w.spec.dir} · {w.spec.profile} ·{" "}
              {analysisLabel(w.spec)} {w.error}
              <button onClick={() => act({ action: "unwatch", id: w.id })}>
                Dejar de vigilar
              </button>
            </div>
          ))}
          {!tasks.length && <p>No hay vídeos en cola.</p>}
          {[...tasks].reverse().map((t) => (
            <div key={t.id} className="nc-row nc-note">
              <strong>{t.item.key}</strong>
              <small>
                {t.spec.profile} · {analysisLabel(t.spec)}
              </small>
              {status[t.state]} {t.error}
              {t.state === "done" && (
                <button
                  onClick={() => {
                    setOnly(t.id);
                    filterState("");
                    show("Bandeja");
                  }}
                >
                  {t.clips?.length || 0} momentos
                </button>
              )}
              {["failed", "credentials"].includes(t.state) && (
                <button onClick={() => act({ action: "retry", id: t.id })}>
                  Reintentar
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {playing && (
        <div role="dialog" aria-label="Vista previa" className="nc-modal">
          <button onClick={() => play("")}>
            Cerrar <X size={16} />
          </button>
          <video controls autoPlay src={preview(bucket, playing)} />
        </div>
      )}
    </section>
  );
}
