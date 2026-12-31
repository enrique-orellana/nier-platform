import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  BrainCircuit,
  Captions,
  Database,
  Film,
  LockKeyhole,
  Monitor,
  Play,
  Square,
  Loader2,
} from "lucide-react";
import { desktopRequest } from "../desktop";

const models = [
  ["whisper", "Whisper", "Transcribes speech into captions.", Captions],
  ["yamnet", "YAMNet", "Detects music and other sounds.", AudioLines],
  [
    "ollama",
    "Ollama",
    "Serves local language and vision models.",
    BrainCircuit,
  ],
];
const required = [
  ["PostgreSQL", "Project history and saved edits", Database, "database"],
  ["Editor and API", "Workspace and background jobs", Monitor, "editor"],
  ["Remotion", "Video rendering and exports", Film, "renderer"],
];
const labels = {
  off: "Stopped",
  ready: "Running",
  starting: "Starting",
  stopping: "Stopping",
  busy: "In use",
  external: "External",
  failed: "Failed",
};

function idleTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function ModelRow({ model, data, pending, onAction }) {
  const [key, name, summary, Icon] = model;
  const { state, remaining, memory } = data;
  const active = state === "ready" || state === "busy";
  const waiting = pending || state === "starting" || state === "stopping";
  const canStart = state === "off" || state === "failed";
  const action = canStart || state === "starting" ? "Start" : "Stop";
  const detail =
    state === "external"
      ? "Managed outside OpenShorts."
      : state === "failed"
        ? "Could not start. Check the desktop logs."
        : key === "ollama" && state === "off"
          ? "Start before using local AI."
          : state === "off"
            ? "Starts automatically when needed."
            : remaining != null
              ? `Stops in ${idleTime(remaining)} if idle.`
              : summary;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-5">
      <Icon className="size-5 shrink-0 text-zinc-400" aria-hidden="true" />
      <div className="min-w-[170px] flex-1">
        <h3 className="font-medium text-sm">{name}</h3>
        <p className="mt-1 text-xs text-zinc-400">{detail}</p>
      </div>
      <div className="flex items-center gap-4 max-sm:w-full max-sm:pl-9">
        {memory != null && (
          <span className="text-xs tabular-nums text-zinc-400">
            {memory} MiB
          </span>
        )}
        <span
          className={`inline-flex w-20 items-center gap-2 text-xs ${active ? "text-lime-300" : state === "failed" ? "text-amber-300" : "text-zinc-400"}`}
        >
          <span className="size-1.5 rounded-full bg-current" />
          {pending
            ? pending === "start"
              ? "Starting"
              : "Stopping"
            : labels[state]}
        </span>
        {state === "external" ? (
          <span className="flex w-24 justify-center text-zinc-500">
            <LockKeyhole className="size-4" aria-hidden="true" />
          </span>
        ) : (
          <button
            type="button"
            disabled={Boolean(waiting) || (!canStart && state !== "ready")}
            aria-label={`${action} ${name}`}
            onClick={() => onAction(key, action.toLowerCase())}
            className="ml-auto inline-flex h-9 w-24 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 text-sm font-medium hover:bg-white/10 disabled:opacity-50"
          >
            {waiting ? (
              <Loader2 className="size-3 animate-spin" />
            ) : canStart ? (
              <Play className="size-3" />
            ) : (
              <Square className="size-3" />
            )}
            {action}
          </button>
        )}
      </div>
    </li>
  );
}

export default function DesktopServices({ onOllamaChange }) {
  const [workers, setWorkers] = useState(null);
  const [pending, setPending] = useState({});
  const [error, setError] = useState("");
  const refresh = useRef(null);
  useEffect(() => {
    let timer;
    let request;
    async function poll() {
      clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const data = await desktopRequest("services", {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setWorkers(data);
      } catch {
        if (!controller.signal.aborted) setWorkers(false);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
      }
    }
    refresh.current = poll;
    poll();
    return () => {
      clearTimeout(timer);
      request.abort();
      refresh.current = null;
    };
  }, []);
  async function change(key, action) {
    setError("");
    setPending((current) => ({ ...current, [key]: action }));
    try {
      const updated = await desktopRequest(`services/${key}/${action}`, {
        method: "POST",
        signal: AbortSignal.timeout(70000),
      });
      setWorkers((current) => current && { ...current, [key]: updated });
      if (key === "ollama") onOllamaChange?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setPending((current) => ({ ...current, [key]: null }));
      refresh.current?.();
    }
  }
  return (
    <div className="h-full overflow-y-auto p-5 md:p-8">
      <div className="mx-auto max-w-4xl space-y-8 pb-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">Services</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Manage local models and see how much memory they use.
          </p>
        </header>
        <section aria-label="Local models">
          <h2 className="mb-3 text-sm font-medium">Local models</h2>
          {error && (
            <p role="alert" className="mb-3 text-sm text-amber-300">
              {error}
            </p>
          )}
          {workers ? (
            <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.025]">
              {models.map((model) => (
                <ModelRow
                  key={model[0]}
                  model={model}
                  data={workers[model[0]]}
                  pending={pending[model[0]]}
                  onAction={change}
                />
              ))}
            </ul>
          ) : (
            <p role="status" className="text-sm text-zinc-400">
              {workers === null
                ? "Connecting…"
                : "Cannot reach desktop services. Reconnecting…"}
            </p>
          )}
          <p className="mt-3 text-xs leading-5 text-zinc-400">
            Whisper and YAMNet stop when idle and restart on demand. Ollama can
            keep its server running after unloading a model.
          </p>
        </section>
        <section aria-label="Required services">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
            <LockKeyhole className="size-4 text-zinc-400" />
            Required services
          </h2>
          <ul className="divide-y divide-white/10 rounded-xl border border-white/10">
            {required.map(([name, detail, Icon, key]) => (
              <li key={name} className="flex items-center gap-4 px-5 py-4">
                <Icon className="size-5 text-zinc-500" aria-hidden="true" />
                <div className="flex-1 text-sm">
                  {name}
                  <span className="mt-1 block text-xs text-zinc-400">
                    {detail}
                  </span>
                </div>
                {workers?.required ? (
                  <span
                    className={
                      workers.required[key]
                        ? "text-xs text-lime-300"
                        : "text-xs text-amber-300"
                    }
                  >
                    {workers.required[key] ? "Ready" : "Unavailable"}
                  </span>
                ) : (
                  <span className="text-xs text-zinc-400">Required</span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs leading-5 text-zinc-400">
            These services run until you close OpenShorts. Save edits and finish
            active jobs before closing the window.
          </p>
        </section>
      </div>
    </div>
  );
}
