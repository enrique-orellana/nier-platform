import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, lstatSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { bundleToSingleHtml } from "@hyperframes/core/compiler";
import { lintHyperframeHtml } from "@hyperframes/core/lint";
import {
  createStudioApi,
  PREVIEW_BUNDLE_OPTIONS,
  STUDIO_MANUAL_EDITS_PATH,
  STUDIO_MOTION_PATH,
  createStudioManualEditsRenderBodyScript,
  createStudioMotionRenderBodyScript,
  createHeldHistory,
  grantCaptureLoads,
  thumbnailDeviceScaleFactor,
} from "@hyperframes/studio-server";
import { encoderJobOptions } from "@hyperframes/studio-server/encoder-options";
import { projectStore } from "./projects.mjs";
import { InputError } from "./composition.mjs";

const workspace = projectStore(process.argv[2]);
const key = randomBytes(32).toString("hex");
const cookie = randomBytes(32).toString("hex");
const editor = "http://localhost:18575";
const dist = "./node_modules/hyperframes/dist";
let origin,
  active,
  history,
  rendering = false;
const app = new Hono();
let requests = 0,
  lastActivity = Date.now();
const projects = () =>
  workspace.listProjects().map(({ id, title }) => ({ id, title }));

function hostViewportTransform(projectDir) {
  const indexPath = join(projectDir, "index.html");
  if (!existsSync(indexPath)) return;
  const html = readFileSync(indexPath, "utf8");
  const width = html.match(/data-width="(\d+)"/)?.[1];
  const height = html.match(/data-height="(\d+)"/)?.[1];
  if (!width || !height) return;
  return (content) =>
    content
      .replace(
        /(<meta\s+name="viewport"\s+content="width=)\d+(,\s*height=)\d+/i,
        `$1${width}$2${height}`,
      )
      .replace(
        /(\bwidth:\s*)\d+(px;\s*\n?\s*height:\s*)\d+(px;)/g,
        (match, before, middle, after) =>
          match.includes("1920") || match.includes("1080")
            ? `${before}${width}${middle}${height}${after}`
            : match,
      );
}

function startRender(opts) {
  const { jobId: id, outputPath, project } = opts;
  if (rendering)
    return {
      id,
      outputPath,
      status: "failed",
      progress: 0,
      error: "Wait for the current export to finish.",
    };
  const controller = new AbortController();
  const state = {
    id,
    outputPath,
    status: "rendering",
    progress: 0,
    cancel: () => controller.abort(),
  };
  rendering = true;
  async function render() {
    const { createRenderJob, executeRenderJob } =
      await import("@hyperframes/producer");
    const renderBodyScripts = [];
    for (const [path, make] of [
      [STUDIO_MANUAL_EDITS_PATH, createStudioManualEditsRenderBodyScript],
      [STUDIO_MOTION_PATH, createStudioMotionRenderBodyScript],
    ]) {
      const p = join(project.dir, path);
      if (existsSync(p) && lstatSync(p).isFile()) {
        const script = make(readFileSync(p, "utf8"));
        if (script) renderBodyScripts.push(script);
      }
    }
    const {
      fps,
      quality,
      format,
      gifLoop,
      variables,
      range,
      outputResolution,
      useGpu,
      pageMotionBlur,
    } = opts;
    const job = createRenderJob({
      fps,
      quality,
      format,
      gifLoop,
      variables,
      range,
      outputResolution,
      useGpu,
      pageMotionBlur,
      entryFile: opts.composition || "index.html",
      workers: 2,
      allowOutsideProjectAssets: false,
      ...encoderJobOptions(opts),
      renderBodyScripts,
    });
    await executeRenderJob(
      job,
      project.dir,
      outputPath,
      (j) => {
        state.progress = j.progress;
        state.stage = j.currentStage;
      },
      controller.signal,
    );
    if (!controller.signal.aborted) {
      state.outputPath = job.outputPath || outputPath;
      state.status = "complete";
      state.progress = 100;
    }
  }
  render()
    .catch((error) => {
      state.status = controller.signal.aborted ? "cancelled" : "failed";
      state.error = error.message;
      console.error(error);
    })
    .finally(() => {
      rendering = false;
    });
  return state;
}

const api = createStudioApi(
  {
    listProjects: () => (active ? [active] : []),
    resolveProject: (id) =>
      active?.id === id ? workspace.resolveProject(id) : null,
    outsideAssetsAllowed: () => false,
    history: () => history?.get(),
    historyState: () => history?.state(),
    async generateThumbnail(opts) {
      if (
        opts.signal.aborted ||
        !opts.previewUrl.startsWith(origin + "/api/projects/")
      )
        return null;
      const { default: puppeteer } = await import("puppeteer-core");
      const browser = await puppeteer.launch({
        executablePath: process.env.HYPERFRAMES_BROWSER_PATH,
        headless: true,
      });
      try {
        const page = await browser.newPage();
        await page.setViewport({
          width: opts.width,
          height: opts.height,
          deviceScaleFactor: thumbnailDeviceScaleFactor(opts),
        });
        await grantCaptureLoads(await page.createCDPSession(), opts.previewUrl);
        await page.goto(opts.previewUrl, {
          waitUntil: "domcontentloaded",
          timeout: 20000,
        });
        await page.evaluate(async (time) => {
          await document.fonts.ready;
          window.__hf?.seek?.(time);
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }, opts.seekTime);
        return Buffer.from(
          await page.screenshot({
            type: opts.format === "png" ? "png" : "jpeg",
          }),
        );
      } finally {
        await browser.close();
      }
    },
    async bundle(dir, options) {
      const html = await bundleToSingleHtml(dir, {
        ...PREVIEW_BUNDLE_OPTIONS,
        ...options,
      });
      return html.replace(
        'data-hyperframes-preview-runtime="1" src=""',
        'data-hyperframes-preview-runtime="1" src="/api/runtime.js"',
      );
    },
    runtimeUrl: "/api/runtime.js",
    lint: lintHyperframeHtml,
    serverOrigin: () => origin,
    rendersDir: (project) => join(project.dir, "renders"),
    startRender,
    async listRegistryCatalog() {
      if (!active) return [];
      // These are HyperFrames' registry modules for the pinned 0.10.84 Studio.
      const { listRegistryItems, loadAllItems } = await import(
        new URL(
          "./node_modules/hyperframes/dist/resolver-EQB7PLRH.js",
          import.meta.url,
        )
      );
      const { loadProjectConfig } = await import(
        new URL(
          "./node_modules/hyperframes/dist/projectConfig-5RXNU4JO.js",
          import.meta.url,
        )
      );
      const { fromReceivedRegistry } = await import(
        new URL(
          "./node_modules/hyperframes/dist/add-ERLAIBPA.js",
          import.meta.url,
        )
      );
      const baseUrl = loadProjectConfig(active.dir).registry;
      const registry = {
        baseUrl,
        publicOnly: fromReceivedRegistry(active.dir, baseUrl),
      };
      const entries = await listRegistryItems(undefined, registry);
      return loadAllItems(
        entries.filter(
          (item) =>
            item.type === "hyperframes:block" ||
            item.type === "hyperframes:component",
        ),
        registry,
      );
    },
    async installRegistryBlock({ project, blockName }) {
      if (!active || active.id !== project.id)
        throw new InputError("Reopen the project before installing a block.");
      const { addToProject, primaryInstalledTarget } = await import(
        new URL(
          "./node_modules/hyperframes/dist/add-ERLAIBPA.js",
          import.meta.url,
        )
      );
      const { registryTargetPath } = await import(
        new URL(
          "./node_modules/hyperframes/dist/publication-2BYO67LU.js",
          import.meta.url,
        )
      );
      const { result, item } = await addToProject({
        name: blockName,
        projectDir: project.dir,
        skipClipboard: true,
        source: "studio",
        transformHtml: hostViewportTransform(project.dir),
      });
      for (const warning of result.warnings) {
        process.stderr.write(`hyperframes:registry ${warning}\n`);
      }
      const root = realpathSync(project.dir);
      const primary = primaryInstalledTarget(item);
      const primaryPath = registryTargetPath(root, primary);
      const others = result.written
        .filter((path) => path !== primaryPath)
        .map((path) => relative(root, path).split(sep).join("/"));
      return {
        written: result.written.includes(primaryPath)
          ? [primary, ...others]
          : others,
        block: item,
      };
    },
  },
  {
    sandboxDirectOpens: true,
    sandboxThumbnailCaptures: true,
    refuseOtherSitesPlainFileLoads: true,
  },
);

app.use("*", async (c, next) => {
  if ("http://" + c.req.header("host") !== origin)
    return c.text("Forbidden", 403);
  const from = c.req.header("origin");
  if (c.req.path.startsWith("/bridge/")) {
    if (from !== editor) return c.text("Forbidden", 403);
    c.header("Access-Control-Allow-Origin", editor);
    c.header("Access-Control-Allow-Credentials", "true");
    c.header(
      "Access-Control-Allow-Headers",
      "Content-Type, X-OpenShorts-Studio",
    );
    c.header("Access-Control-Allow-Methods", "GET, POST, PUT");
    c.header("Cache-Control", "no-store");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    if (c.req.header("X-OpenShorts-Studio") !== key)
      return c.text("Forbidden", 403);
  } else {
    // Sandboxed previews have no cookies. The SDK validates their per-project token.
    const preview =
      ["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
      (c.req.path === "/api/runtime.js" ||
        /^\/api\/projects\/[a-f0-9]{32}\/preview\/~[a-zA-Z0-9_-]+(\/|$)/.test(
          c.req.path,
        ));
    const authenticated =
      preview ||
      getCookie(c, "openshortsStudio") === cookie ||
      c.req.header("x-hyperframes-studio-key") === cookie;
    if (!authenticated || (from && from !== origin && from !== "null"))
      return c.text("Forbidden", 403);
    if (!preview && !["GET", "HEAD"].includes(c.req.method) && from !== origin)
      return c.text("Forbidden", 403);
  }
  requests++;
  try {
    await next();
  } finally {
    requests--;
    lastActivity = Date.now();
  }
  if (c.req.path === "/") {
    c.res.headers.set(
      "Content-Security-Policy",
      "frame-ancestors 'self' " + editor,
    );
    c.res.headers.set("Cache-Control", "no-store");
  }
});
app.onError((error, c) => {
  if (error instanceof InputError) return c.json({ error: error.message }, 400);
  console.error(error);
  return c.json(
    { error: "Studio could not complete this action. See Studio.log." },
    500,
  );
});
app.post("/bridge/session", (c) => {
  setCookie(c, "openshortsStudio", cookie, {
    httpOnly: true,
    sameSite: "Strict",
    path: "/",
  });
  return c.json({ projects: projects() });
});
app.post("/bridge/ping", (c) => c.json({ ok: true }));
app.put("/bridge/import", bodyLimit({ maxSize: 8 * 1024 ** 3 }), async (c) => {
  if (!c.req.raw.body) throw new InputError("Choose a video to import.");
  const project = await workspace.create(c.req.query("name"), c.req.raw.body);
  return c.json({ id: project.id, projects: projects() });
});
app.post("/bridge/blank", async (c) => {
  const project = await workspace.create(
    c.req.query("name"),
    null,
    c.req.query("aspect"),
  );
  return c.json({ id: project.id, projects: projects() });
});
app.post("/bridge/:id/open", async (c) => {
  const project = workspace.resolveProject(c.req.param("id"));
  if (!project) throw new InputError("Project not found.");
  if (active?.id !== project.id) {
    await history?.close();
    history = createHeldHistory({
      projectDir: project.dir,
      historyRoot: join(process.argv[2], ".history"),
    });
  }
  active = project;
  return c.json({ id: project.id });
});
app.get("/bridge/:id/context", (c) =>
  c.json(workspace.context(c.req.param("id"))),
);
app.get("/bridge/:id/frames", async (c) =>
  c.json(await workspace.frames(c.req.param("id"))),
);
app.post("/bridge/:id/edit", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
  const { version, plan, undo } = await c.req.json();
  if (rendering)
    throw new InputError(
      "Wait for the export to finish before changing the timeline.",
    );
  if (active?.id !== c.req.param("id"))
    throw new InputError("Reopen the project before editing.");
  return c.json(
    workspace.update(c.req.param("id"), version, plan, undo === true),
  );
});
app.get("/api/runtime.js", (c) =>
  c.body(readFileSync(join(dist, "hyperframe.runtime.iife.js")), 200, {
    "Content-Type": "text/javascript",
  }),
);
app.get("/api/events", (c) => c.body(null, 204));
app.get("/api/open-in-desktop", (c) =>
  c.json({
    available: false,
    installed: false,
    handoff: false,
    os: process.platform,
  }),
);
app.get("/api/environment/ffmpeg", (c) =>
  c.json({
    ok: spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0,
  }),
);
app.all("/api/*", (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.slice(4);
  return api.fetch(new Request(url, c.req.raw));
});
const openshortsStudioTheme = `<style id="openshorts-hyperframes-theme">
:root, :host {
  color-scheme: dark !important;
  --color-bg-0: #09090b !important;
  --color-bg-1: #09090b !important;
  --color-bg-2: #1c1c1f !important;
  --color-input: #27272a !important;
  --color-surface: #18181b !important;
  --color-surface-alt: #18181b !important;
  --color-raised: #27272a !important;
  --color-text-0: #fafafa !important;
  --color-text-1: #fafafa !important;
  --color-text-body: #fafafa !important;
  --color-text-2: #d4d4d8 !important;
  --color-text-muted: #a1a1aa !important;
  --color-accent: #ebebeb !important;
  --color-accent-hover: #ffffff !important;
  --color-on-accent: #18181b !important;
  --color-accent-ink: #ebebeb !important;
  --color-ring: #e5e5e5 !important;
  --color-selection: #2563eb !important;
  --color-border-strong: #3f3f46 !important;
}
</style>`;

app.get("/", (c) =>
  c.html(
    readFileSync(join(dist, "studio/index.html"), "utf8")
      .replace(
        "<head>",
        `<head>
  <meta name="x-hyperframes-studio-key" content="${cookie}">
  <script>
    localStorage.setItem("hyperframes-studio:telemetryDisabled","true");
    try {
      const preferences = JSON.parse(localStorage.getItem("hf-studio-ui-preferences") || "{}");
      if (preferences.theme !== "dark")
        localStorage.setItem("hf-studio-ui-preferences", JSON.stringify({ ...preferences, theme: "dark" }));
    } catch {
      localStorage.setItem("hf-studio-ui-preferences", JSON.stringify({ theme: "dark" }));
    }
  </script>`,
      )
      .replace("</head>", `${openshortsStudioTheme}\n</head>`),
  ),
);
app.get("*", serveStatic({ root: dist + "/studio" }));
const server = serve(
  { fetch: app.fetch, hostname: "127.0.0.1", port: 0 },
  ({ port }) => {
    origin = "http://localhost:" + port;
    process.stdout.write(JSON.stringify({ origin, key }) + "\n");
  },
);
process.stdin.resume();
async function shutdown() {
  server.close();
  await history?.close();
  process.exit(0);
}
process.stdin.on("end", shutdown);
setInterval(() => {
  if (!requests && !rendering && Date.now() - lastActivity > 90000)
    void shutdown();
}, 15000).unref();
