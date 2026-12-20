import { useState, useEffect, useRef, useCallback } from "react";
import {
  FolderOpen,
  Search,
  ArrowDownAZ,
  ArrowDownZA,
  Check,
  SlidersHorizontal,
  CheckCircle2,
  Wand2,
  Folder,
  Eye,
  AudioLines,
  LayoutGrid,
  List,
  Play,
  ChevronRight,
  Cloud,
  Star,
  X,
  Inbox,
  Clock,
} from "lucide-react";
import { getApiUrl } from "../config";
import { DiscoveryDialog, FolderTile, ClipPreview } from "./DiscoveryLibrary";
import SourceMoments, { ProjectStatus } from "./DiscoveryInbox";
import DiscoveryActivity from "./DiscoveryActivity";
import { frameKey, memoryCache, requestFrame } from "./discoveryCache";
import { useVisibleSync, readSignal } from "./useVisibleSync";
import { SUBTITLE_LANGUAGES } from "./subtitleLanguages";
import "./discovery.css";

const base = "/api/discovery";
const collator = new Intl.Collator("es", {
  numeric: true,
  sensitivity: "base",
});
const providers = {
  ollama: "Ollama",
  "openai-codex": "OpenAI Codex (ChatGPT)",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  lmstudio: "LM Studio",
};
const keyHeaders = { gemini: "X-Gemini-Key", openrouter: "X-AI-Api-Key" };
function analysisLabel(spec) {
  const opts = spec.options || {};
  if (spec.mode === "transcript") {
    const source = opts["X-AI-Transcription-Provider"];
    if (!source) return "Transcripción";
    return [
      source === "local" ? "Whisper local" : "OpenRouter",
      opts["X-AI-Correction-Model"] &&
        "Corrección: " + opts["X-AI-Correction-Model"],
      providers[opts["X-AI-Provider"]],
      opts["X-AI-Analyze-Model"] || opts["X-Clip-Ollama-Model"],
    ]
      .filter(Boolean)
      .join(" · ");
  }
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
function Thumb({ src, version }) {
  const ref = useRef(null);
  const [frame, setFrame] = useState(null);
  useEffect(() => {
    let unsubscribe;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !unsubscribe) {
        unsubscribe = requestFrame(version, src, (result) => {
          setFrame(result);
          observer.disconnect();
        });
      } else if (!entry.isIntersecting) {
        unsubscribe?.();
        unsubscribe = null;
      }
    });
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      unsubscribe?.();
    };
  }, [src, version]);
  const seconds = frame?.seconds;
  return (
    <span className="nc-thumb" ref={ref}>
      {frame?.image && <img alt="" src={frame.image} />}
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
function CorrectionReport({ id, onClose }) {
  const [report, setReport] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api("?corrections=" + encodeURIComponent(id), { signal: controller.signal })
      .then(setReport)
      .catch((error) => {
        if (!controller.signal.aborted) setReport({ error: error.message });
      });
    return () => controller.abort();
  }, [id]);
  return (
    <DiscoveryDialog title="Correcciones de transcripción" onClose={onClose}>
      <div className="nc-config-scroll nc-fields">
        {!report && <p>Cargando…</p>}
        {report?.error && <p role="alert">{report.error}</p>}
        {report?.changes?.length === 0 && (
          <p>Se conservó la transcripción sin cambios.</p>
        )}
        {report?.changes?.map((edit, index) => (
          <article className="nc-edit" key={index}>
            <strong>
              {clock(edit.start)} – {clock(edit.end)} ·{" "}
              {edit.uncertain ? "Dudosa · se conservó el original" : "Aplicada"}
            </strong>
            <p>
              <small>Whisper</small> {edit.original}
            </p>
            <p>
              <small>Sugerencia</small> {edit.suggestion}
            </p>
          </article>
        ))}
      </div>
    </DiscoveryDialog>
  );
}

export default function Discovery({
  getHeaders,
  model,
  origin,
  codexConnected,
  codexModels = {},
  ollamaModels = [],
  ollamaTextModels = [],
  studioTextModels = [],
  settingsTextModel,
  transcriptionModel = "openai/whisper-large-v3",
  transcriptionLanguage = "auto",
  transcriptionRoute = "",
  studioModels = [],
  studioUrl,
  settingsProvider,
  settingsModel,
  error,
  onSettings,
}) {
  const [lastReview, setLastReview] = useState("");
  const [only, setOnly] = useState("");
  const [tab, show] = useState("Explorer");
  const [dir, change] = useState(
    () => sessionStorage.getItem("discovery-dir") || "",
  );
  const [listing, list] = useState({ items: [] });
  const [foldersCache] = useState(() => memoryCache(20, 60000));
  const [queue, update] = useState({});
  const [loading, wait] = useState(false);
  const [message, notify] = useState("");
  const [busy, lock] = useState(false);
  const [selected, select] = useState([]);
  const [category, categorize] = useState("");
  const [filter, search] = useState("");
  const [state, filterState] = useState("");
  const [grid, toggle] = useState(
    () => localStorage.getItem("discovery-view") !== "list",
  );
  const [descending, reverse] = useState(false);
  const [configuring, configure] = useState(false);
  const [folderError, setFolderError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const searchField = useRef(null);
  const [playing, play] = useState("");
  const [favorites, bookmark] = useState(() =>
    JSON.parse(localStorage.getItem("discovery-stars") || "[]"),
  );
  const [scope, setScope] = useState("folder");
  const [visualProvider, chooseVisualProvider] = useState(() => {
    const saved = localStorage.getItem("discovery-provider");
    return Object.hasOwn(providers, saved) ? saved : "ollama";
  });
  const [spec, set] = useState({
    mode: "vision",
    output_language: "",
    profile: "Art House BTS",
    prompt: profiles["Art House BTS"],
    min: 3,
    max: 30,
    limit: 3,
    recursive: false,
  });
  const spoken = spec.mode === "transcript";
  const [audioOverride, setAudioLanguage] = useState("");
  const audioLanguage = audioOverride || transcriptionLanguage || "auto";
  const sameLanguage =
    spoken && Object.hasOwn(SUBTITLE_LANGUAGES, audioLanguage);
  const outputLanguage =
    spec.output_language || (sameLanguage ? audioLanguage : "");
  const providerSettings = useRef(null);
  const textLanguageField = useRef(null);
  const [speech, chooseSpeech] = useState("local");
  const [whisper, chooseWhisper] = useState("");
  const localModel =
    whisper || listing.discoveryWhisper || listing.localSpeechModel;
  const [reportId, showReport] = useState("");
  const [correction, setCorrection] = useState(() => ({
    enabled: localStorage.getItem("discovery-correction"),
    model: localStorage.getItem("discovery-correction-model"),
    effort: localStorage.getItem("discovery-correction-effort"),
    frames: localStorage.getItem("discovery-correction-frames") !== "0",
  }));
  const correct =
    spoken &&
    speech === "local" &&
    (correction.enabled === null
      ? !!listing.correctionModel
      : correction.enabled === "1");
  const editors = codexModels.models || [];
  const editor = editors.find(
    (m) =>
      m.id === (correction.model || listing.correctionModel || "gpt-6.3-astra"),
  );
  const levels = editor?.efforts || [];
  const correctionEffort =
    levels.find((e) => e.id === correction.effort)?.id ||
    levels.find((e) => e.id === "high")?.id ||
    editor?.defaultEffort ||
    "";
  const sendFrames = correct && !!editor?.supportsVision && correction.frames;
  function changeCorrection(key, value) {
    setCorrection({ ...correction, [key]: value });
    localStorage.setItem(
      "discovery-correction" + (key === "enabled" ? "" : "-" + key),
      typeof value === "boolean" ? (value ? "1" : "0") : value,
    );
    confirm(false);
  }
  const [textProvider, chooseTextProvider] = useState(() => {
    const saved = localStorage.getItem("discovery-text-provider");
    return Object.hasOwn(providers, saved) ? saved : "ollama";
  });
  const provider = spoken ? textProvider : visualProvider;
  const chooseProvider = spoken ? chooseTextProvider : chooseVisualProvider;
  const modelKey =
    (spoken ? "discovery-text-model-" : "discovery-model-") + provider;
  const needsRouter = spoken && speech === "openrouter";
  const savedModel = spoken ? settingsTextModel : settingsModel;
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
        ? spoken
          ? ollamaTextModels
          : ollamaModels
        : provider === "lmstudio"
          ? spoken
            ? studioTextModels
            : studioModels
          : []) || [];
  const catalogMode = isCodex || (spoken && provider === "ollama");
  const configured =
    provider === settingsProvider && savedModel !== "auto" ? savedModel : "";
  const defaults = {
    ollama:
      spoken && ollamaTextModels.length
        ? ollamaTextModels.some((entry) => entry.id === model)
          ? model
          : ollamaTextModels[0].id
        : model,
    "openai-codex":
      configured || codexModels.defaultModel || codexModels.models?.[0]?.id,
    openrouter: configured || "openai/gpt-4o-mini",
    gemini: configured || "gemini-2.5-flash",
    lmstudio: configured || suggestions[0]?.id,
  };
  const analysisModel =
    models[modelKey] ??
    localStorage.getItem(modelKey) ??
    defaults[provider] ??
    "";
  const effortModel =
    spoken && isCodex && suggestions.find((m) => m.id === analysisModel);
  const efforts = effortModel?.efforts || [];
  const effortKey = "discovery-text-effort-" + analysisModel;
  const savedEffort = models[effortKey] ?? localStorage.getItem(effortKey);
  const effort =
    efforts.find((e) => e.id === savedEffort)?.id ||
    efforts.find((e) => e.id === effortModel.defaultEffort)?.id ||
    "";
  function chooseModel(value) {
    setModels({ ...models, [modelKey]: value });
    if (value.trim()) localStorage.setItem(modelKey, value.trim());
    else localStorage.removeItem(modelKey);
  }
  const providerKey = (name) => keys[name] ?? "";
  const [rights, confirm] = useState(false);
  useEffect(() => {
    confirm(false);
  }, [correct, sendFrames, editor?.id, correctionEffort, localModel]);
  const anchor = useRef(null);
  const patch = (values) => set((prev) => ({ ...prev, ...values }));
  const { root, bucket, items } = listing;
  const tasks = queue.tasks || [];

  useEffect(() => {
    if (tab !== "Explorer" || configuring || playing) return;
    function focusSearch(e) {
      if (
        e.key !== "/" ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target.closest?.("input,textarea,select,[contenteditable]")
      )
        return;
      e.preventDefault();
      searchField.current?.focus();
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [configuring, playing, tab]);
  const [synced, setSynced] = useState(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(null);
  const load = useCallback(async (background = false) => {
    if (background && request.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await api("", { signal: controller.signal });
      if (request.current !== controller) return;
      update(result);
      setSynced(new Date());
      setStale(false);
    } catch {
      if (request.current === controller) setStale(true);
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }, []);
  const syncQueue = useCallback(() => load(true), [load]);
  useVisibleSync(syncQueue, 5000, !error);
  useEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [error]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (error) return;
    const cached = foldersCache.get(dir);
    wait(!cached);
    setFolderError("");
    list((prev) => cached?.listing || { ...prev, items: [], directory: null });
    if (cached) sessionStorage.setItem("discovery-dir", dir);
  }, [dir, error, foldersCache]);
  const syncFolder = useCallback(
    async (signal, initial) => {
      const cached = foldersCache.get(dir);
      if (initial && cached && Date.now() - cached.time < 5000) return;
      try {
        const data = await api("?dir=" + encodeURIComponent(dir), {
          signal: readSignal(signal),
        });
        if (signal.aborted) return;
        const next = { ...data, items: data.items || [], directory: dir };
        foldersCache.put(dir, { time: Date.now(), listing: next });
        list((prev) =>
          JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
        );
        sessionStorage.setItem("discovery-dir", dir);
        setFolderError("");
      } catch (e) {
        if (!signal.aborted) {
          setFolderError(e.message);
        }
      } finally {
        if (!signal.aborted) wait(false);
      }
    },
    [dir, foldersCache],
  );
  useVisibleSync(
    syncFolder,
    30000,
    !error && (!bucket || (tab === "Explorer" && !configuring && !playing)),
  );
  if (error) return <p className="p-8">{error}</p>;
  async function act(data) {
    if (busy) return;
    lock(true);
    setSubmitError("");
    notify("");
    try {
      const headers = { "Content-Type": "application/json" };
      const retrySpec =
        data.action === "retry"
          ? tasks.find((t) => t.id === data.id)?.spec
          : null;
      if (
        retrySpec?.mode === "transcript" &&
        !retrySpec.options?.["X-AI-Transcription-Provider"]
      ) {
        Object.assign(
          headers,
          getHeaders(null, { requiresRemoteTranscription: true }),
        );
      } else if (data.spec || retrySpec) {
        const original = retrySpec?.options;
        const chosenProvider =
          original?.["X-AI-Provider"] || (retrySpec ? "ollama" : provider);
        const source = retrySpec
          ? original?.["X-AI-Transcription-Provider"]
          : spoken
            ? speech
            : null;
        headers["X-AI-Provider"] = chosenProvider;
        if (source) headers["X-AI-Transcription-Provider"] = source;
        const required = new Set([chosenProvider]);
        if (source === "openrouter") required.add("openrouter");
        for (const id of required) {
          if (!keyHeaders[id]) continue;
          if (!providerKey(id).trim())
            throw new Error(
              "Introduce tu clave de " +
                providers[id] +
                " en Configurar análisis.",
            );
          headers[keyHeaders[id]] = providerKey(id).trim();
        }
        if (data.spec) {
          if (spoken) {
            headers["X-AI-Transcription-Language"] = audioLanguage;
            if (!needsRouter && listing.discoveryWhisper)
              headers["X-AI-Transcription-Model"] = localModel;
            if (correct) {
              headers["X-AI-Correction-Model"] = editor.id;
              headers["X-AI-Correction-Effort"] = correctionEffort;
              headers["X-AI-Correction-Frames"] = sendFrames ? "1" : "0";
            }
            if (needsRouter) {
              headers["X-AI-Transcription-Model"] = transcriptionModel;
              if (transcriptionRoute.trim())
                headers["X-AI-Transcription-OpenRouter-Provider"] =
                  transcriptionRoute.trim();
            }
          }
          if (provider === "ollama") {
            headers["X-Clip-Ollama-Base-Url"] = origin;
            headers["X-Clip-Ollama-Model"] = analysisModel.trim();
          } else {
            headers[spoken ? "X-AI-Analyze-Model" : "X-AI-Vision-Model"] =
              analysisModel.trim();
            if (effort) headers["X-AI-Analyze-Reasoning-Effort"] = effort;
            if (provider === "lmstudio")
              headers["X-AI-Base-Url"] = studioOrigin.trim();
          }
        }
      }
      const res = await api("", {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      });
      if (data.action === "review") setLastReview(data.id);
      if (data.spec) {
        setNotice(
          data.action === "watch"
            ? "Seguimiento activado"
            : res.added === 1
              ? "1 vídeo añadido a la cola"
              : res.added > 1
                ? res.added + " vídeos añadidos a la cola"
                : "No hay vídeos nuevos para añadir",
        );
        configure(false);
        confirm(false);
        show("Actividad");
        select([]);
        setScope("folder");
      }
      await load();
    } catch (e) {
      if (data.spec) setSubmitError(e.message);
      else notify(e.message);
    } finally {
      lock(false);
    }
  }
  function star(key) {
    const next = favorites.includes(key)
      ? favorites.filter((x) => x !== key)
      : [...favorites, key];
    bookmark(next);
    localStorage.setItem("discovery-stars", JSON.stringify(next));
  }
  function changeView(next) {
    toggle(next);
    localStorage.setItem("discovery-view", next ? "grid" : "list");
  }
  function resetSearch() {
    categorize("");
    search("");
  }
  function clearSelection() {
    select([]);
    setScope("folder");
    confirm(false);
    anchor.current = null;
  }
  const navigate = (key) => {
    if (key !== dir) {
      patch({ recursive: false });
      confirm(false);
      if (scope === "watch") setScope("folder");
    }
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

  visible.sort(
    (a, b) =>
      (descending ? -1 : 1) *
      collator.compare(fileName(a.key), fileName(b.key)),
  );
  const folders = visible.filter((f) => f.folder);
  const files = visible.filter((f) => !f.folder);
  const videos = files.map((f) => f.key);
  const chosen = new Set(selected);
  const allVisible = videos.length > 0 && videos.every((v) => chosen.has(v));
  const folderVideoCount = items.filter((f) => !f.folder).length;
  const hasFolders = items.some((f) => f.folder);
  const location = "/" + (root || "") + (dir ? "/" + dir : "");
  function updateSelection(next) {
    if (!next.length) {
      clearSelection();
      if (configuring) configure(false);
      return;
    }
    select(next);
    setScope("selection");
    confirm(false);
  }
  function pick(key, shift) {
    const i = videos.indexOf(key),
      j = videos.indexOf(anchor.current);
    anchor.current = key;
    if (shift && i >= 0 && j >= 0) {
      updateSelection([
        ...new Set([
          ...selected,
          ...videos.slice(Math.min(i, j), Math.max(i, j) + 1),
        ]),
      ]);
    } else {
      updateSelection(
        selected.includes(key)
          ? selected.filter((v) => v !== key)
          : [...selected, key],
      );
    }
  }
  const inbox = tasks
    .flatMap((task) =>
      (task.clips || []).map((clip, index) => ({ task, clip, index })),
    )
    .sort((a, b) => b.clip.score - a.clip.score);
  const groups = new Map();
  if (tab === "Bandeja") {
    for (const row of inbox) {
      if ((row.clip.state || "") !== state || (only && row.task.id !== only))
        continue;
      const { item, source_digest } = row.task;
      const source = JSON.stringify([
        item.key,
        item.size,
        item.etag,
        item.modified,
        source_digest,
      ]);
      if (!groups.has(source)) groups.set(source, []);
      groups.get(source).push(row);
    }
  }
  const pending = inbox.filter((x) => !x.clip.state).length;
  const reviewed = tasks.find((t) => t.id === lastReview);
  const visibleProjects = new Set(
    [...groups.values()].map((rows) => rows[0].task.project_key),
  );
  const busyTasks = tasks.filter((t) =>
    ["running", "queued"].includes(t.state),
  ).length;
  function sourceIssue() {
    if (scope === "selection" && !selected.length)
      return "Selecciona un vídeo o cambia el origen.";
    if (
      scope === "folder" &&
      !folderVideoCount &&
      !(spec.recursive && hasFolders)
    )
      return hasFolders
        ? "Incluye las subcarpetas o abre una que contenga vídeos."
        : "Esta carpeta no contiene vídeos.";
    return "";
  }
  function providerIssue() {
    if (spoken && speech === "local" && !listing.localSpeechModel)
      return "Whisper local no está configurado en el servidor.";
    if (needsRouter && !providerKey("openrouter").trim())
      return "Introduce tu clave de OpenRouter.";
    if (needsRouter && !transcriptionModel.trim())
      return "Elige un modelo de transcripción en Ajustes.";
    if ((isCodex || correct) && !codexConnected)
      return "Conecta ChatGPT en Ajustes.";
    if (correct && !editor) return "Elige un modelo de corrección disponible.";
    if (
      !analysisModel.trim() ||
      (catalogMode &&
        suggestions.length > 0 &&
        !suggestions.some((m) => m.id === analysisModel))
    )
      return spoken
        ? "Elige un modelo de texto."
        : "Elige un modelo con visión.";
    if (keyHeaders[provider] && !providerKey(provider).trim())
      return "Introduce tu clave de " + providers[provider] + ".";
    if (provider === "lmstudio" && !studioOrigin.trim())
      return "Introduce la URL de LM Studio.";
    if (spoken && provider === "ollama" && /cloud/i.test(analysisModel))
      return "Elige un modelo local de Ollama.";
    return "";
  }
  const sourceProblem = configuring ? sourceIssue() : "";
  const modelIssue = configuring ? providerIssue() : "";
  const invalidLimits =
    ![spec.min, spec.max, spec.limit].every(Number.isInteger) ||
    spec.min < 1 ||
    spec.max < spec.min ||
    spec.max > 300 ||
    spec.limit < 1 ||
    spec.limit > 15;
  const issue =
    sourceProblem ||
    (!outputLanguage && "Elige el idioma de los textos") ||
    (invalidLimits &&
      "Usa segundos enteros de 1 a 300 en orden y de 1 a 15 cortes.") ||
    modelIssue;
  const whisperLabel = (id) =>
    id
      ?.replace("Systran/faster-whisper-", "Whisper ")
      .replace("large-v3", "Large V3");
  const modelSummary = [
    spoken && (needsRouter ? "OpenRouter" : whisperLabel(localModel)),
    providers[provider],
    analysisModel,
    correct && "Corrección con ChatGPT",
  ]
    .filter(Boolean)
    .join(" · ");
  const disabled =
    busy || !rights || !bucket || loading || !!folderError || !!issue;
  const openSettings = () => {
    configure(false);
    onSettings();
  };
  const sourceLabel =
    scope === "selection"
      ? selected.length +
        (selected.length === 1
          ? " vídeo seleccionado"
          : " vídeos seleccionados")
      : (scope === "watch" ? "Vigilar " : "") + location;
  return (
    <section className="nc">
      <header className="nc-header">
        <Cloud size={26} className="nc-accent" />
        <h1>Nextcloud</h1>
        <nav aria-label="Discovery">
          {[
            ["Explorer", FolderOpen, null],
            ["Favoritos", Star, null],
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
      {tab === "Favoritos" && (
        <section className="nc-stack">
          <h2>Carpetas favoritas</h2>
          {!favorites.length ? (
            <div className="nc-empty">
              <Star size={30} />
              <strong>Aún no hay favoritos</strong>
              <p>
                Marca una carpeta con la estrella en Explorer para guardarla
                aquí.
              </p>
              <button onClick={() => show("Explorer")}>
                Explorar archivos
              </button>
            </div>
          ) : (
            <div className="nc-folders">
              {favorites.map((path) => (
                <FolderTile
                  key={path}
                  name={fileName(path) || root || "Inicio"}
                  path={"/" + (root || "") + (path ? "/" + path : "")}
                  favorite
                  onFavorite={() => star(path)}
                  open={() => {
                    navigate(path);
                    show("Explorer");
                  }}
                />
              ))}
            </div>
          )}
        </section>
      )}
      {tab === "Explorer" && (
        <div className="nc-work">
          <div className="nc-tools nc-row">
            <div className="nc-search">
              <Search size={17} />
              <input
                ref={searchField}
                aria-label="Buscar en la carpeta"
                placeholder="Buscar o pegar enlace de Nextcloud"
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
              {filter ? (
                <button
                  className="nc-icon"
                  aria-label="Borrar búsqueda"
                  onClick={() => search("")}
                >
                  <X size={15} />
                </button>
              ) : (
                <kbd>/</kbd>
              )}
            </div>
            <div className="nc-row nc-toolset">
              <label className="nc-filter">
                <SlidersHorizontal size={15} />{" "}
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
              </label>
              <button
                className="nc-icon nc-sort"
                title={descending ? "Ordenar de A a Z" : "Ordenar de Z a A"}
                aria-label="Orden descendente"
                aria-pressed={descending}
                onClick={() => reverse(!descending)}
              >
                {descending ? (
                  <ArrowDownZA size={18} />
                ) : (
                  <ArrowDownAZ size={18} />
                )}
              </button>
              <div className="nc-switch" role="group" aria-label="Vista">
                <button
                  aria-label="Cuadrícula"
                  title="Cuadrícula"
                  aria-pressed={grid}
                  onClick={() => changeView(true)}
                >
                  <LayoutGrid size={17} />
                </button>
                <button
                  aria-label="Lista"
                  title="Lista"
                  aria-pressed={!grid}
                  onClick={() => changeView(false)}
                >
                  <List size={18} />
                </button>
              </div>
            </div>
          </div>
          <div className="nc-row nc-path">
            <button
              onClick={() => navigate("")}
              aria-current={dir ? undefined : "page"}
            >
              <FolderOpen size={19} />
              {root || "Inicio"}
            </button>
            {dir &&
              dir.split("/").map((part, i, parts) => (
                <button
                  key={i}
                  aria-current={i === parts.length - 1 ? "page" : undefined}
                  onClick={() => navigate(parts.slice(0, i + 1).join("/"))}
                >
                  <ChevronRight size={14} />
                  {part}
                </button>
              ))}
            <button
              className="nc-icon"
              aria-label="Favorito"
              aria-pressed={favorites.includes(dir)}
              title="Favorito"
              onClick={() => star(dir)}
            >
              <Star
                size={16}
                fill={favorites.includes(dir) ? "currentColor" : "none"}
              />
            </button>
            {folderError && listing.directory === dir && (
              <small role="status">Sin conexión. Reintentando…</small>
            )}
            <span className="nc-count">
              {!loading &&
                !folderError &&
                [
                  folders.length > 0 &&
                    folders.length +
                      (folders.length === 1 ? " carpeta" : " carpetas"),
                  files.length > 0 &&
                    files.length + (files.length === 1 ? " vídeo" : " vídeos"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
            </span>
          </div>
          {loading ? (
            <p role="status" className="nc-empty">
              Cargando carpeta…
            </p>
          ) : folderError && listing.directory !== dir ? (
            <div role="alert" className="nc-empty">
              <p>{folderError}</p>
              <span>Reintentando automáticamente…</span>
            </div>
          ) : (
            <>
              {folders.length > 0 && (
                <div
                  aria-label="Carpetas"
                  className={grid ? "nc-folders" : "nc-folders nc-list"}
                >
                  {folders.map((f) => (
                    <FolderTile
                      key={f.key}
                      name={fileName(f.key)}
                      favorite={favorites.includes(f.key)}
                      onFavorite={() => star(f.key)}
                      open={() => navigate(f.key)}
                    />
                  ))}
                </div>
              )}
              {files.length > 0 ? (
                <section className="nc-videos">
                  <div className="nc-row nc-bulk">
                    <h2>Vídeos</h2>
                    <button
                      aria-pressed={allVisible}
                      onClick={() =>
                        updateSelection(
                          allVisible
                            ? selected.filter((v) => !videos.includes(v))
                            : [...new Set([...selected, ...videos])],
                        )
                      }
                    >
                      {allVisible
                        ? "Desmarcar visibles"
                        : "Seleccionar visibles"}{" "}
                      ({videos.length})
                    </button>
                  </div>
                  <div className={grid ? "nc-grid" : "nc-grid nc-list"}>
                    {files.map((item) => {
                      const name = fileName(item.key),
                        checked = selected.includes(item.key),
                        task = taskFor(item),
                        src = preview(bucket, item.key),
                        version = frameKey(src, item);
                      return (
                        <article
                          className="nc-file"
                          key={item.key}
                          data-selected={checked}
                        >
                          <button
                            className="nc-open"
                            aria-label={"Reproducir " + name}
                            title={"Reproducir " + name}
                            onClick={(e) =>
                              e.ctrlKey || e.shiftKey || e.metaKey
                                ? pick(item.key, e.shiftKey)
                                : play(item.key)
                            }
                          >
                            <Thumb key={version} version={version} src={src} />
                          </button>
                          <button
                            className="nc-select"
                            aria-pressed={checked}
                            title={name}
                            onClick={(e) => pick(item.key, e.shiftKey)}
                          >
                            <span className="nc-check">
                              {checked && <Check size={14} strokeWidth={3} />}
                            </span>
                            <span className="nc-file-info">
                              <strong>{name}</strong>
                              <small>
                                {(item.size / 1048576).toFixed(1)} MB ·{" "}
                                {task ? status[task.state] : "Nuevo"}
                              </small>
                            </span>
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ) : filter || category ? (
                <div className="nc-empty">
                  <p>
                    {folders.length
                      ? "Sin vídeos coincidentes"
                      : "Sin resultados"}
                  </p>
                  <button onClick={resetSearch}>Quitar filtros</button>
                </div>
              ) : !folders.length ? (
                <div className="nc-empty">
                  <Folder size={28} />
                  <strong>Carpeta vacía</strong>
                  <p>
                    Abre otra carpeta o activa el seguimiento para los próximos
                    vídeos.
                  </p>
                </div>
              ) : null}
            </>
          )}
          <div className="nc-dock">
            <div className="nc-dock-info">
              {scope === "selection" ? (
                <CheckCircle2 size={22} />
              ) : (
                <FolderOpen size={22} />
              )}
              <div>
                <strong title={sourceLabel}>{sourceLabel}</strong>
                <small>
                  {scope === "selection"
                    ? "Selección manual"
                    : scope === "watch"
                      ? "Seguimiento continuo"
                      : spec.recursive
                        ? "Con subcarpetas"
                        : !folderVideoCount && hasFolders
                          ? "Abre una carpeta o incluye las subcarpetas al configurar."
                          : "Solo esta carpeta"}
                </small>
              </div>
            </div>
            {selected.length > 0 && (
              <button
                className="nc-icon"
                aria-label="Limpiar selección"
                title="Limpiar selección"
                onClick={clearSelection}
              >
                <X size={17} />
              </button>
            )}
            <div className="nc-engine">
              {spec.mode === "vision" ? (
                <Eye size={16} />
              ) : (
                <AudioLines size={16} />
              )}
              <div>
                <strong>
                  {spoken
                    ? (needsRouter ? "OpenRouter" : "Whisper local") +
                      " → " +
                      providers[provider]
                    : providers[provider]}
                </strong>
                <small title={analysisModel}>
                  {analysisModel || "Elige un modelo"}
                </small>
              </div>
            </div>
            <button
              className="nc-primary"
              disabled={loading || !bucket || !!folderError || busy}
              onClick={() => {
                setSubmitError("");
                confirm(false);
                configure(true);
              }}
            >
              <Wand2 size={17} />
              Configurar análisis
            </button>
          </div>
          {configuring && (
            <DiscoveryDialog
              title="Descubrir momentos"
              onClose={() => configure(false)}
              busy={busy}
            >
              <div className="nc-config-scroll">
                <fieldset
                  className="nc-config-body"
                  disabled={busy}
                  onChange={() => setSubmitError("")}
                >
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
                    {scope === "selection" ? (
                      <details className="nc-selection">
                        <summary>Ver selección ({selected.length})</summary>
                        {selected.map((key) => (
                          <div key={key} className="nc-row">
                            <span>{key}</span>
                            <button
                              aria-label={"Quitar " + key}
                              className="nc-icon"
                              onClick={() => pick(key, false)}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </details>
                    ) : (
                      <>
                        <small className="nc-source">
                          {location} · {folderVideoCount}{" "}
                          {folderVideoCount === 1
                            ? "vídeo directo"
                            : "vídeos directos"}
                          {(filter || category) && " · Se ignoran los filtros"}
                          {scope === "watch" &&
                            " · Existentes y nuevos, cada minuto"}
                        </small>
                        {(hasFolders ||
                          scope === "watch" ||
                          spec.recursive) && (
                          <label className="nc-consent">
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
                        )}
                      </>
                    )}
                    <div
                      className="nc-switch nc-modes"
                      role="group"
                      aria-label="Tipo de análisis"
                    >
                      <button
                        aria-pressed={spec.mode === "vision"}
                        onClick={() => {
                          patch({ mode: "vision" });
                          confirm(false);
                        }}
                      >
                        <Eye size={16} />
                        Visión
                      </button>
                      <button
                        aria-pressed={spec.mode === "transcript"}
                        onClick={() => {
                          patch({ mode: "transcript" });
                          confirm(false);
                        }}
                      >
                        <AudioLines size={16} />
                        Transcripción
                      </button>
                    </div>
                    <div className="nc-languages">
                      {spoken && (
                        <label>
                          Idioma del audio
                          <select
                            aria-label="Idioma del audio"
                            value={audioLanguage}
                            onChange={(event) => {
                              setAudioLanguage(event.target.value);
                            }}
                          >
                            <option value="auto">Automático</option>
                            {Object.entries(SUBTITLE_LANGUAGES).map(
                              ([code, name]) => (
                                <option key={code} value={code}>
                                  {name}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                      )}
                      <label>
                        Idioma de los textos
                        <select
                          ref={textLanguageField}
                          aria-label="Idioma de los textos"
                          aria-invalid={!outputLanguage}
                          aria-describedby="nc-language-help"
                          value={spec.output_language}
                          onChange={(event) => {
                            patch({ output_language: event.target.value });
                          }}
                        >
                          <option value="" disabled={!sameLanguage}>
                            {sameLanguage
                              ? "Igual que el audio"
                              : "Elige un idioma"}
                          </option>
                          {Object.entries(SUBTITLE_LANGUAGES).map(
                            ([code, name]) => (
                              <option key={code} value={code}>
                                {name}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                    </div>
                    <small id="nc-language-help">
                      {spoken
                        ? "Textos para títulos, descripciones y ganchos."
                        : "Visión analiza fotogramas sin transcribir el audio."}
                    </small>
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
                  </div>
                  <details
                    ref={providerSettings}
                    className="nc-providers"
                    onToggle={(event) => {
                      if (event.currentTarget.open)
                        event.currentTarget.scrollIntoView?.({
                          block: "start",
                        });
                    }}
                  >
                    <summary>
                      <SlidersHorizontal size={16} />
                      Proveedores y modelos
                      <small>{modelSummary}</small>
                      <ChevronRight size={16} />
                    </summary>
                    <div className="nc-fields nc-options">
                      <div className="nc-vision">
                        {spoken && (
                          <>
                            <label>
                              Proveedor de transcripción
                              <select
                                value={speech}
                                onChange={(e) => {
                                  chooseSpeech(e.target.value);
                                  confirm(false);
                                }}
                              >
                                <option value="local">
                                  Whisper local (Speaches)
                                </option>
                                <option value="openrouter">OpenRouter</option>
                              </select>
                            </label>
                            {speech === "local" &&
                            listing.discoveryWhisper &&
                            listing.discoveryWhisper !==
                              listing.localSpeechModel ? (
                              <label>
                                Modelo de Whisper
                                <select
                                  value={localModel}
                                  onChange={(e) =>
                                    chooseWhisper(e.target.value)
                                  }
                                >
                                  {[
                                    listing.discoveryWhisper,
                                    listing.localSpeechModel,
                                  ].map((id) => (
                                    <option key={id} value={id}>
                                      {whisperLabel(id)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : (
                              <small>
                                {speech === "local"
                                  ? listing.localSpeechModel
                                  : transcriptionModel}
                              </small>
                            )}
                            {needsRouter && provider !== "openrouter" && (
                              <label>
                                Clave de OpenRouter para transcripción
                                <input
                                  type="password"
                                  autoComplete="off"
                                  value={providerKey("openrouter")}
                                  onChange={(e) =>
                                    setKeys({
                                      ...keys,
                                      openrouter: e.target.value,
                                    })
                                  }
                                />
                              </label>
                            )}
                          </>
                        )}
                        <label>
                          {spoken ? "Análisis del texto" : "Proveedor visual"}
                          <select
                            value={provider}
                            onChange={(e) => {
                              chooseProvider(e.target.value);
                              localStorage.setItem(
                                spoken
                                  ? "discovery-text-provider"
                                  : "discovery-provider",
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
                          {spoken ? "Modelo de texto" : "Modelo visual"}
                          {catalogMode && suggestions.length ? (
                            <select
                              value={analysisModel}
                              onChange={(e) => chooseModel(e.target.value)}
                            >
                              {!suggestions.some(
                                (m) => m.id === analysisModel,
                              ) && (
                                <option value={analysisModel} disabled>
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
                              placeholder={
                                spoken
                                  ? "ID del modelo de texto"
                                  : "ID del modelo con visión"
                              }
                              value={analysisModel}
                              onChange={(e) => chooseModel(e.target.value)}
                            />
                          )}
                        </label>
                        {efforts.length > 0 && (
                          <label>
                            Esfuerzo de razonamiento
                            <select
                              value={effort}
                              onChange={(event) => {
                                const value = event.target.value;
                                confirm(false);
                                setModels({ ...models, [effortKey]: value });
                                localStorage.setItem(effortKey, value);
                              }}
                            >
                              {!effort && (
                                <option value="">Predeterminado</option>
                              )}
                              {efforts.map((e) => (
                                <option
                                  key={e.id}
                                  value={e.id}
                                  title={e.description}
                                >
                                  {e.label || e.id}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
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
                              value={providerKey(provider)}
                              onChange={(e) =>
                                setKeys({ ...keys, [provider]: e.target.value })
                              }
                            />
                          </label>
                        )}
                        {provider === "ollama" && (
                          <button onClick={openSettings}>
                            Configurar Ollama
                          </button>
                        )}
                        {isCodex && !codexConnected && (
                          <button onClick={openSettings}>
                            Conectar ChatGPT en Ajustes
                          </button>
                        )}
                      </div>
                      {spoken && speech === "local" && (
                        <div className="nc-correction">
                          <label className="nc-consent">
                            <input
                              type="checkbox"
                              checked={correct}
                              onChange={(e) =>
                                changeCorrection(
                                  "enabled",
                                  e.target.checked ? "1" : "0",
                                )
                              }
                            />
                            Corregir con ChatGPT
                          </label>
                          {correct && (
                            <>
                              <label>
                                Modelo de corrección
                                <select
                                  value={editor?.id || ""}
                                  onChange={(e) =>
                                    changeCorrection("model", e.target.value)
                                  }
                                >
                                  {!editor && (
                                    <option value="" disabled>
                                      Elige un modelo
                                    </option>
                                  )}
                                  {editors.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.label || m.id}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {levels.length > 0 && (
                                <label>
                                  Esfuerzo de corrección
                                  <select
                                    value={correctionEffort}
                                    onChange={(e) =>
                                      changeCorrection("effort", e.target.value)
                                    }
                                  >
                                    {levels.map((e) => (
                                      <option key={e.id} value={e.id}>
                                        {e.label || e.id}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {editor?.supportsVision && (
                                <label className="nc-consent">
                                  <input
                                    type="checkbox"
                                    checked={sendFrames}
                                    onChange={(e) =>
                                      changeCorrection(
                                        "frames",
                                        e.target.checked,
                                      )
                                    }
                                  />{" "}
                                  Usar contexto visual
                                </label>
                              )}
                              <small>
                                ChatGPT recibirá el texto, el perfil y las
                                instrucciones
                                {sendFrames
                                  ? " y hasta 3 fotogramas por bloque"
                                  : ""}
                                . Consume cuota. Revisa los cambios en
                                Actividad.
                              </small>
                              {!codexConnected && (
                                <button onClick={openSettings}>
                                  Conectar ChatGPT
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </details>
                  <small className="nc-routing">
                    {spoken ? (
                      <>
                        {needsRouter
                          ? "Audio a OpenRouter."
                          : "Audio transcrito en local."}{" "}
                        {["ollama", "lmstudio"].includes(provider)
                          ? "Análisis local."
                          : "Texto e instrucciones a " +
                            providers[provider] +
                            "."}
                      </>
                    ) : provider === "ollama" ? (
                      "Análisis visual con Ollama."
                    ) : (
                      "Fotogramas e instrucciones a " +
                      providers[provider] +
                      "."
                    )}
                    {(correct ||
                      needsRouter ||
                      !["ollama", "lmstudio"].includes(provider)) &&
                      " Puede consumir cuota o generar costes."}
                  </small>
                </fieldset>
              </div>
              <footer className="nc-footer">
                {(submitError || issue) && (
                  <p role="alert">
                    {submitError ||
                      (issue === modelIssue ? (
                        <button
                          className="nc-resolve"
                          onClick={() => {
                            if (providerSettings.current.open)
                              providerSettings.current.scrollIntoView?.({
                                block: "start",
                              });
                            else providerSettings.current.open = true;
                            providerSettings.current
                              .querySelector("summary")
                              .focus();
                          }}
                        >
                          {issue} Revisar modelos <ChevronRight size={14} />
                        </button>
                      ) : !outputLanguage && !sourceProblem ? (
                        <button
                          className="nc-resolve"
                          onClick={() => textLanguageField.current.focus()}
                        >
                          {issue}
                          <ChevronRight size={14} />
                        </button>
                      ) : (
                        issue
                      ))}
                  </p>
                )}
                <div className="nc-row">
                  <label className="nc-consent">
                    <input
                      type="checkbox"
                      required
                      checked={rights}
                      disabled={busy}
                      onChange={(e) => confirm(e.target.checked)}
                    />{" "}
                    <span>
                      Tengo derechos para procesar este material.
                      {correct &&
                        (sendFrames
                          ? " Autorizo enviar texto y fotogramas a ChatGPT."
                          : " Autorizo enviar texto a ChatGPT.")}
                      {!rights && !issue && (
                        <small>Marca esta casilla para continuar.</small>
                      )}
                    </span>
                  </label>
                  <button
                    className="nc-primary"
                    disabled={disabled}
                    onClick={() =>
                      act({
                        action: scope === "watch" ? "watch" : "scan",
                        keys: scope === "selection" ? selected : [],
                        spec: { ...spec, output_language: outputLanguage, dir },
                        acknowledged: rights,
                      })
                    }
                  >
                    {busy
                      ? "Enviando…"
                      : scope === "watch"
                        ? "Activar seguimiento"
                        : scope === "selection"
                          ? "Analizar selección"
                          : "Analizar carpeta"}
                  </button>
                </div>
              </footer>
            </DiscoveryDialog>
          )}
        </div>
      )}
      {tab === "Bandeja" && (
        <div className="nc-stack">
          <div className="nc-row nc-inbox-title">
            <h2>Momentos por vídeo</h2>
            <small>
              Los cortes aprobados de cada vídeo se reúnen en un solo proyecto.
            </small>
            <select
              value={state}
              aria-label="Estado"
              onChange={(e) => {
                setLastReview("");
                filterState(e.target.value);
              }}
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
          {reviewed && !visibleProjects.has(reviewed.project_key) && (
            <ProjectStatus
              task={reviewed}
              project={queue.projects?.[reviewed.project_key]}
              act={act}
              busy={busy}
              showName
            />
          )}
          {!groups.size && (
            <div className="nc-empty">
              <Inbox size={29} />
              <strong>No hay momentos en esta vista.</strong>
              {state === "" &&
              inbox.some(
                (row) =>
                  row.clip.state === "approved" &&
                  (!only || row.task.id === only),
              ) ? (
                <button onClick={() => filterState("approved")}>
                  Ver cortes aprobados
                </button>
              ) : (
                <p>Los cortes aparecerán aquí cuando termine el análisis.</p>
              )}
            </div>
          )}
          {[...groups].map(([id, rows]) => (
            <SourceMoments
              key={id}
              task={rows[0].task}
              rows={rows}
              src={preview(bucket, rows[0].task.item.key)}
              api={api}
              groupTakes={groupTakes}
              analysisLabel={analysisLabel}
              project={queue.projects?.[rows[0].task.project_key]}
              act={act}
              busy={busy}
            />
          ))}
        </div>
      )}
      {tab === "Actividad" && (
        <DiscoveryActivity
          queue={queue}
          synced={synced}
          stale={stale}
          notice={notice}
          root={root}
          busy={busy}
          act={act}
          analysisLabel={analysisLabel}
          explore={() => show("Explorer")}
          onReport={showReport}
          onResults={(task) => {
            setOnly(task.id);
            filterState(
              task.clips.every((clip) => clip.state) ? task.clips[0].state : "",
            );
            show("Bandeja");
          }}
        />
      )}
      {reportId && (
        <CorrectionReport id={reportId} onClose={() => showReport("")} />
      )}
      {playing && (
        <ClipPreview
          files={videos}
          playing={playing}
          play={play}
          selected={selected}
          pick={pick}
          src={preview(bucket, playing)}
        />
      )}
    </section>
  );
}
