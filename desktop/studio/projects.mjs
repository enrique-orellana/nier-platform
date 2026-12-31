import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, extname } from "node:path";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  createWriteStream,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { fileContentVersion } from "@hyperframes/studio-server";
import { composition, describe, edit, InputError } from "./composition.mjs";

const plainDir = (path) => existsSync(path) && lstatSync(path).isDirectory();
const file = (path) => existsSync(path) && lstatSync(path).isFile();

export function projectStore(root) {
  mkdirSync(root, { recursive: true });
  function resolveProject(id) {
    if (!/^[a-f0-9]{32}$/.test(id)) return null;
    const base = join(root, id),
      dir = join(base, "project");
    if (
      !plainDir(base) ||
      !plainDir(dir) ||
      !file(join(dir, "index.html")) ||
      !file(join(base, "name.txt"))
    )
      return null;
    return { id, dir, title: readFileSync(join(base, "name.txt"), "utf8") };
  }
  function listProjects() {
    return readdirSync(root)
      .map(resolveProject)
      .filter(Boolean)
      .sort(
        (a, b) =>
          lstatSync(join(b.dir, "index.html")).mtimeMs -
          lstatSync(join(a.dir, "index.html")).mtimeMs,
      );
  }
  async function create(name, stream, aspect = "portrait") {
    const title = (name || "").trim().slice(0, 120) || "Untitled";
    const ext = extname(name || "").toLowerCase();
    if (stream && ![".mp4", ".webm", ".mov", ".m4v"].includes(ext))
      throw new InputError("Choose an MP4, MOV, M4V or WebM video.");
    const id = randomUUID().replaceAll("-", "");
    const base = join(root, id),
      dir = join(base, "project"),
      assets = join(dir, "assets");
    mkdirSync(base);
    try {
      mkdirSync(assets, { recursive: true });
      const options = { width: 1080, height: 1920, duration: 6 };
      if (aspect === "landscape")
        Object.assign(options, { width: 1920, height: 1080 });
      if (aspect === "square") options.height = 1080;
      if (stream) {
        const source = "source" + ext;
        const path = join(assets, source);
        await pipeline(stream, createWriteStream(path, { flags: "wx" }));
        try {
          const { stdout } = await promisify(execFile)(
            "ffprobe",
            [
              "-v",
              "error",
              "-protocol_whitelist",
              "file",
              "-format_whitelist",
              "mov,matroska,webm",
              "-show_entries",
              "format=duration:stream=codec_type,width,height,duration:stream_disposition=attached_pic:stream_side_data=rotation",
              "-of",
              "json",
              path,
            ],
            { windowsHide: true, timeout: 30000 },
          );
          const { streams, format } = JSON.parse(stdout);
          const video = streams.find(
            (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
          );
          const turn = video.side_data_list?.some(
            (s) => Math.abs(s.rotation) % 180 === 90,
          );
          const width = turn ? video.height : video.width,
            height = turn ? video.width : video.height;
          Object.assign(options, {
            source,
            width: width + (width % 2),
            height: height + (height % 2),
            duration: Number(video.duration || format.duration),
            audio: streams.some((s) => s.codec_type === "audio"),
          });
        } catch {
          throw new InputError(
            "This video could not be read. Try a local H.264 MP4.",
          );
        }
      }
      const html = composition(options);
      copyFileSync(
        new URL("./node_modules/gsap/dist/gsap.min.js", import.meta.url),
        join(assets, "gsap.min.js"),
      );
      copyFileSync(
        new URL(
          "../../remotion/public/fonts/OpenShortsSans-Bold.ttf",
          import.meta.url,
        ),
        join(assets, "bold.ttf"),
      );
      writeFileSync(join(base, "name.txt"), title);
      writeFileSync(join(dir, "index.html"), html);
      return resolveProject(id);
    } catch (error) {
      // Only remove the directory exclusively created for this incomplete import.
      rmSync(base, { recursive: true, force: true });
      throw error;
    }
  }
  function snapshot(id) {
    const project = resolveProject(id);
    if (!project) throw new InputError("Project not found.");
    const path = join(project.dir, "index.html");
    if (lstatSync(path).size > 5000000)
      throw new InputError("This composition is too large for AI editing.");
    const html = readFileSync(path, "utf8");
    const version = fileContentVersion(html);
    const undo = join(root, id, "undo.json");
    return { project, path, html, version, undo };
  }
  function context(id) {
    const { html, version, undo } = snapshot(id);
    const canUndo =
      file(undo) && JSON.parse(readFileSync(undo, "utf8")).after === version;
    return { version, canUndo, scene: describe(html) };
  }
  async function frames(id) {
    const { project, html } = snapshot(id);
    const assets = join(project.dir, "assets");
    const clip = describe(html).clips.find(
      (c) => c.id === "footage" && c.type === "video",
    );
    const source = ["mp4", "mov", "m4v", "webm"]
      .map((ext) => join(assets, "source." + ext))
      .find(file);
    if (!clip || !plainDir(assets) || !source)
      throw new InputError("Frame samples need the original video layer.");
    const images = [];
    for (const ratio of [0.1, 0.4, 0.7, 0.9]) {
      const { stdout } = await promisify(execFile)(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-ss",
          String(clip.mediaStart + clip.duration * ratio),
          "-protocol_whitelist",
          "file",
          "-format_whitelist",
          "mov,matroska,webm",
          "-i",
          source,
          "-frames:v",
          "1",
          "-vf",
          "scale=480:480:force_original_aspect_ratio=decrease",
          "-f",
          "image2pipe",
          "-c:v",
          "mjpeg",
          "pipe:1",
        ],
        { encoding: "buffer", timeout: 20000, windowsHide: true },
      );
      if (stdout.length) images.push(stdout.toString("base64"));
    }
    if (!images.length) throw new InputError("Unable to sample source frames.");
    return images;
  }
  function save(path, data) {
    const tmp = path + "." + randomUUID() + ".tmp";
    writeFileSync(tmp, data, { flag: "wx" });
    renameSync(tmp, path);
  }
  function update(id, version, plan, revert = false) {
    const current = snapshot(id);
    if (current.version !== version)
      throw new InputError("The project changed. Review it and try again.");
    const { html, path, undo } = current;
    let next;
    if (revert) {
      const last = file(undo) && JSON.parse(readFileSync(undo, "utf8"));
      if (last?.after !== version)
        throw new InputError("Newer Studio changes prevent undo.");
      next = last.before;
    } else {
      next = edit(html, plan);
      save(
        undo,
        JSON.stringify({ before: html, after: fileContentVersion(next) }),
      );
    }
    save(path, next);
    return context(id);
  }
  return { resolveProject, listProjects, create, context, update, frames };
}
