import { useCallback, useEffect, useState } from "react";
import { Clapperboard, FileVideo, Plus, Upload } from "lucide-react";
import { connectStudio } from "../studio";

const button =
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary =
  button + " bg-primary text-primary-foreground hover:brightness-110";
const control =
  "rounded-lg border border-border bg-background px-3 py-2 text-sm";

export default function HyperFramesStudio() {
  const [studio, setStudio] = useState(null);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [busy, setBusy] = useState("Starting Studio…");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  const open = useCallback(async (session, item) => {
    await session.request(item.id + "/open", "POST");
    setProject(item);
    setError("");
    window.history.replaceState({ studioProject: item.id }, "");
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    let timer;

    async function load() {
      setBusy("Starting Studio…");
      setError("");
      try {
        const session = await connectStudio(abort.signal);
        if (abort.signal.aborted) return;
        setStudio(session);
        const available = Array.isArray(window.history.state?.studioProjects)
          ? window.history.state.studioProjects
          : session.projects;
        setProjects(available);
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
        const selected = available.find(
          (item) => item.id === window.history.state?.studioProject,
        );
        if (selected) await open(session, selected);
      } catch (loadError) {
        if (!abort.signal.aborted) setError(loadError.message);
      } finally {
        if (!abort.signal.aborted) setBusy("");
      }
    }

    load();
    return () => {
      clearInterval(timer);
      abort.abort();
    };
  }, [attempt, open]);

  useEffect(() => {
    if (!studio) return;
    const handleOpenProject = (event) => {
      const { id, projects: queuedProjects } = event.detail || {};
      const available = Array.isArray(queuedProjects)
        ? queuedProjects
        : projects;
      if (Array.isArray(queuedProjects)) setProjects(queuedProjects);
      const selected = available.find((item) => item.id === id);
      if (!selected || selected.id === project?.id) return;
      setBusy("Opening project…");
      setError("");
      open(studio, selected)
        .catch((openError) => setError(openError.message))
        .finally(() => setBusy(""));
    };
    window.addEventListener(
      "openshorts:studio-open-project",
      handleOpenProject,
    );
    return () =>
      window.removeEventListener(
        "openshorts:studio-open-project",
        handleOpenProject,
      );
  }, [open, project?.id, projects, studio]);

  async function run(label, action) {
    if (busy) return;
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (runError) {
      setError(runError.message);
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
      items.find((item) => item.id === id),
    );
  }

  if (!project)
    return (
      <section className="h-full overflow-auto bg-background px-6 py-14">
        <div className="mx-auto max-w-3xl space-y-7">
          <header>
            <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
              <Clapperboard className="text-primary" />
              HyperFrames Studio
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Open a HyperFrames composition or start one from a video.
            </p>
          </header>
          {(error || busy) && (
            <p
              role={error ? "alert" : "status"}
              className={
                "text-xs break-words " +
                (error ? "text-red-400" : "text-muted-foreground")
              }
            >
              {error || busy}
            </p>
          )}
          {!studio && !busy && (
            <button
              className={primary}
              onClick={() => setAttempt((value) => value + 1)}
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
                onChange={(event) => {
                  const file = event.target.files[0];
                  event.target.value = "";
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
              {projects.map((item) => (
                <button
                  key={item.id}
                  disabled={!!busy || !studio}
                  onClick={() =>
                    run("Opening project…", () => open(studio, item))
                  }
                  className="flex w-full items-center gap-3 border-b border-border p-3 text-sm hover:bg-muted"
                >
                  <FileVideo size={16} />
                  <span className="truncate">{item.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    );

  return (
    <section className="flex h-full flex-col bg-background">
      <header className="flex min-h-12 items-center gap-3 border-b border-border px-3 text-xs">
        <button
          type="button"
          className="font-semibold hover:text-primary"
          disabled={!!busy}
          onClick={() => {
            window.history.replaceState({}, "");
            setProject(null);
            setError("");
          }}
        >
          HyperFrames
        </button>
        <span className="truncate text-muted-foreground">{project.title}</span>
        {error && (
          <span role="alert" className="ml-auto truncate text-red-400">
            {error}
          </span>
        )}
      </header>
      <iframe
        className="min-h-0 w-full flex-1 border-0"
        title="HyperFrames Studio"
        src={studio.origin + "/#project/" + project.id}
        allow="autoplay; fullscreen; clipboard-read; clipboard-write"
      />
    </section>
  );
}
