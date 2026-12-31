import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Clapperboard,
  FileVideo,
  Plus,
  Sparkles,
  Undo2,
  Upload,
} from "lucide-react";
import { desktopRequest } from "../desktop";
import { connectStudio } from "../studio";

const button =
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary =
  button + " bg-primary text-primary-foreground hover:brightness-110";
const control =
  "rounded-lg border border-border bg-background px-3 py-2 text-sm";

export default function HyperFramesStudio({
  provider,
  getAiHeaders,
  models = [],
  ollamaBaseUrl,
}) {
  const [studio, setStudio] = useState(null);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [revision, setRevision] = useState(0);
  const [undo, setUndo] = useState(false);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [busy, setBusy] = useState("Starting Studio…");
  const [error, setError] = useState("");
  const [summary, setSummary] = useState("");
  const [instruction, setInstruction] = useState("");
  const [frames, setFrames] = useState(false);
  const [model, setModel] = useState("");
  const [attempt, setAttempt] = useState(0);
  const controller = useRef(null);

  async function open(session, item) {
    await session.request(item.id + "/open", "POST");
    setAiAvailable(false);
    setUndo(false);
    setProject(item);
    setSummary("");
    setInstruction("");
    setFrames(false);
    window.history.replaceState({ studioProject: item.id }, "");
    try {
      const context = await session.request(item.id + "/context");
      setUndo(context.canUndo);
      setAiAvailable(true);
    } catch (e) {
      setError(
        e.message +
          " Studio is available for manual editing. Reopen after saving to retry AI.",
      );
    }
  }

  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    let timer;
    async function load() {
      setBusy("Starting Studio…");
      setError("");
      try {
        const session = await connectStudio(abort.signal);
        if (abort.signal.aborted) return;
        setStudio(session);
        setProjects(session.projects);
        timer = setInterval(
          () =>
            session.request("ping", "POST").catch(() => {
              clearInterval(timer);
              if (!abort.signal.aborted) {
                setStudio(null);
                setProject(null);
                setError(
                  "Studio disconnected. Reconnect to load your saved work.",
                );
              }
            }),
          25000,
        );
        const selected = session.projects.find(
          (p) => p.id === window.history.state?.studioProject,
        );
        if (selected) await open(session, selected);
      } catch (e) {
        if (!abort.signal.aborted) setError(e.message);
      } finally {
        if (!abort.signal.aborted) setBusy("");
      }
    }
    load();
    return () => {
      clearInterval(timer);
      abort.abort();
    };
  }, [attempt]);

  async function run(label, action) {
    if (busy) return;
    setBusy(label);
    setError("");
    setSummary("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }
  async function create(path, file) {
    const { id, projects: items } = await studio.request(
      path,
      file ? "PUT" : "POST",
      file,
    );
    setProjects(items);
    await open(
      studio,
      items.find((p) => p.id === id),
    );
  }
  async function change(revert) {
    const { scene, version } = await studio.request(project.id + "/context");
    let plan;
    if (!revert) {
      const config = model
        ? {
            "X-AI-Provider": "ollama",
            "X-AI-Model": model,
            "X-AI-Base-Url": ollamaBaseUrl,
          }
        : getAiHeaders();
      const samples = frames
        ? await studio.request(project.id + "/frames")
        : [];
      plan = await desktopRequest("studio/ai", {
        method: "POST",
        signal: controller.current.signal,
        body: {
          instruction: instruction.trim(),
          scene,
          config,
          frames: samples,
        },
      });
      if (typeof plan.summary !== "string") plan.summary = "";
      if (!plan.operations?.length)
        throw new Error(plan.summary || "Try a more specific change.");
    }
    const next = await studio.request(project.id + "/edit", "POST", {
      version,
      plan: plan && { operations: plan.operations },
      undo: revert,
    });
    setUndo(next.canUndo);
    setRevision((r) => r + 1);
    setSummary(
      revert ? "Last AI edit undone." : plan.summary || "Edit applied.",
    );
    setInstruction("");
  }
  const notice = (error || busy || summary) && (
    <p
      role={error ? "alert" : "status"}
      className={
        "text-xs break-words " +
        (error ? "text-red-400" : "text-muted-foreground")
      }
    >
      {error || busy || summary}
    </p>
  );
  if (!project)
    return (
      <section className="h-full overflow-auto px-6 py-14">
        <div className="mx-auto max-w-3xl space-y-7">
          <header>
            <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
              <Clapperboard className="text-primary" />
              HyperFrames Studio
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Edit a local copy with AI, adjust layers on the timeline and
              export from Studio.
            </p>
          </header>
          {notice}
          {!studio && !busy && (
            <button
              className={primary}
              onClick={() => setAttempt((a) => a + 1)}
            >
              Reconnect
            </button>
          )}
          <fieldset
            disabled={!!busy || !studio}
            className="grid gap-4 lg:grid-cols-2 disabled:opacity-60"
          >
            <label className="relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-7 hover:bg-primary/10 focus-within:ring-2">
              <Upload className="text-primary" size={26} />
              <span className="font-medium">Import video</span>
              <span className="text-xs text-muted-foreground">
                MP4, MOV, M4V or WebM · Up to 8 GB
              </span>
              <input
                type="file"
                aria-label="Import video"
                className="sr-only"
                accept=".mp4,.mov,.webm,.m4v"
                onChange={(e) => {
                  const file = e.target.files[0];
                  e.target.value = "";
                  if (file)
                    run("Copying video…", () =>
                      create(
                        "import?name=" + encodeURIComponent(file.name),
                        file,
                      ),
                    );
                }}
              />
            </label>
            <form
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5"
              onSubmit={(event) => {
                event.preventDefault();
                const params = new URLSearchParams(
                  new FormData(event.currentTarget),
                );
                run("Creating project…", () => create("blank?" + params));
              }}
            >
              <input
                name="name"
                aria-label="Project name"
                maxLength={120}
                className={control}
                placeholder="Untitled composition"
              />
              <select
                name="aspect"
                className={control}
                aria-label="Aspect ratio"
              >
                <option value="portrait">Portrait · 9∶16</option>
                <option value="landscape">Landscape · 16∶9</option>
                <option value="square">Square · 1∶1</option>
              </select>
              <button className={primary}>
                <Plus size={16} />
                New composition
              </button>
            </form>
          </fieldset>
          {projects.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-medium text-muted-foreground">
                Saved on this PC
              </h2>
              {projects.map((p) => (
                <button
                  key={p.id}
                  disabled={!!busy || !studio}
                  onClick={() => run("Opening project…", () => open(studio, p))}
                  className="flex w-full items-center gap-3 border-b border-border p-3 text-sm hover:bg-muted"
                >
                  <FileVideo size={16} />
                  <span className="truncate">{p.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  return (
    <section className="flex h-full flex-col bg-background">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (aiAvailable && instruction.trim())
            run("Editing timeline…", () => change(false));
        }}
        className="space-y-2 border-b border-border p-3"
      >
        <div className="flex flex-wrap items-center gap-3 pl-10 text-xs md:pl-0">
          <button
            type="button"
            className="flex items-center gap-2 font-semibold hover:text-primary"
            disabled={!!busy}
            onClick={() => {
              window.history.replaceState({}, "");
              setProject(null);
              setError("");
              setSummary("");
            }}
          >
            <ArrowLeft size={15} />
            HyperFrames
          </button>
          <span className="mr-auto max-w-52 truncate text-muted-foreground">
            {project.title}
          </span>
          <select
            aria-label="AI model"
            className="max-w-52 rounded bg-muted p-1"
            value={model}
            disabled={!!busy || !aiAvailable}
            onChange={(e) => setModel(e.target.value)}
          >
            <option value="">Settings · {provider}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                Local · {m.id}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={frames}
              onChange={(e) => setFrames(e.target.checked)}
              disabled={!!busy || !aiAvailable}
            />
            Include 4 source frames
          </label>
          <button
            type="button"
            className="flex items-center gap-1 hover:text-primary disabled:opacity-40"
            disabled={!!busy || !undo}
            onClick={() => run("Undoing…", () => change(true))}
          >
            <Undo2 size={15} />
            Undo AI edit
          </button>
        </div>
        <div className="flex gap-2">
          <input
            className={control + " min-w-0 flex-1"}
            maxLength={4000}
            value={instruction}
            disabled={!!busy || !aiAvailable}
            onChange={(e) => setInstruction(e.target.value)}
            aria-label="AI edit"
            placeholder="Trim the first second, brighten the footage and add a bold opening title…"
          />
          <button
            className={primary}
            disabled={!!busy || !aiAvailable || !instruction.trim()}
          >
            <Sparkles size={16} />
            Apply edit
          </button>
        </div>
        {notice || (
          <p className="text-xs text-muted-foreground">
            The selected model receives your prompt, layer text and timing
            {frames ? " plus four source frames" : ""}. Changes apply to the
            saved composition.
          </p>
        )}
      </form>
      <iframe
        className="min-h-0 w-full flex-1 border-0"
        key={revision}
        title="HyperFrames Studio"
        src={studio.origin + "/#project/" + project.id}
        allow="autoplay; fullscreen; clipboard-read; clipboard-write"
      />
    </section>
  );
}
