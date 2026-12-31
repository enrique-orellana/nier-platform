import { parse, parseFragment, serialize } from "parse5";
import { randomUUID } from "node:crypto";

export class InputError extends Error {}

function requireValue(test, message) {
  if (!test) throw new InputError(message);
}
function range(number, min, max) {
  requireValue(
    Number.isFinite(number) && number >= min && number <= max,
    `Expected a number from ${min} to ${max}.`,
  );
  return number;
}
function walk(node) {
  return [node, ...(node.childNodes || []).flatMap(walk)];
}
const get = (node, key) => node.attrs?.find((attr) => attr.name === key)?.value;
function set(node, key, value) {
  const attr = node.attrs.find((a) => a.name === key);
  if (attr) attr.value = String(value);
  else node.attrs.push({ name: key, value: String(value) });
}
function textOnly(node) {
  return (
    ["p", "span", "div", "h1", "h2", "h3", "strong"].includes(node.tagName) &&
    node.childNodes.every((child) => child.nodeName === "#text")
  );
}
function style(node, prop, value) {
  const original = get(node, "style") || "";
  const parts = original
    .split(";")
    .filter(
      (rule) => rule.trim() && rule.split(":")[0].trim().toLowerCase() !== prop,
    );
  set(node, "style", [...parts, prop + ":" + value].join(";"));
}
function read(html) {
  const doc = parse(html);
  const root = walk(doc).find(
    (el) => get(el, "data-composition-id") === "main",
  );
  requireValue(root, "Keep the main composition to use AI edits.");
  const clips = walk(root).filter(
    (el) =>
      get(el, "id") &&
      get(el, "data-track-index") != null &&
      get(el, "data-duration") != null,
  );
  return { doc, root, clips };
}

export function describe(html) {
  const { root, clips } = read(html);
  return {
    duration: Number(get(root, "data-duration")),
    width: Number(get(root, "data-width")),
    height: Number(get(root, "data-height")),
    clips: clips.map((el) => ({
      id: get(el, "id"),
      type: el.tagName,
      start: Number(get(el, "data-start") || 0),
      duration: Number(get(el, "data-duration")),
      track: Number(get(el, "data-track-index")),
      mediaStart: Number(get(el, "data-media-start") || 0),
      text: textOnly(el)
        ? el.childNodes
            .map((n) => n.value)
            .join("")
            .slice(0, 600)
        : undefined,
      motion: get(el, "data-os-motion"),
      style: (get(el, "style") || "")
        .split(";")
        .filter(
          (s) =>
            /^\s*(left|top|color|font-size|opacity|object-fit|background-color|filter)\s*:/i.test(
              s,
            ) && !/url\(/i.test(s),
        )
        .join(";")
        .slice(0, 450),
    })),
  };
}

export function edit(html, plan) {
  requireValue(
    Array.isArray(plan?.operations) &&
      plan.operations.length > 0 &&
      plan.operations.length <= 80,
    "Expected between 1 and 80 edits.",
  );
  const { doc, root, clips } = read(html);
  const byId = new Map(clips.map((el) => [get(el, "id"), el]));
  let lane = Math.max(
    0,
    ...clips.map((el) => Number(get(el, "data-track-index")) || 0),
  );
  for (const op of plan.operations) {
    requireValue(
      op && typeof op === "object" && !Array.isArray(op),
      "Invalid operation.",
    );
    if (op.op === "trim") {
      requireValue(
        Object.keys(op).length === 3,
        "Trim only accepts start and duration.",
      );
      const length = Number(get(root, "data-duration"));
      const offset = range(op.start, 0, length);
      const duration = range(op.duration, 0.1, length - offset + 0.00001);
      for (const [id, node] of byId) {
        const start = Number(get(node, "data-start") || 0);
        const end = start + Number(get(node, "data-duration"));
        const cutStart = Math.max(start, offset);
        const cutEnd = Math.min(end, offset + duration);
        if (cutEnd <= cutStart) {
          node.parentNode.childNodes = node.parentNode.childNodes.filter(
            (n) => n !== node,
          );
          byId.delete(id);
          continue;
        }
        set(node, "data-start", cutStart - offset);
        set(node, "data-duration", cutEnd - cutStart);
        if (["audio", "video"].includes(node.tagName))
          set(
            node,
            "data-media-start",
            Number(get(node, "data-media-start") || 0) + cutStart - start,
          );
      }
      set(root, "data-duration", duration);
      continue;
    }
    const keys = new Set([
      "op",
      "id",
      "text",
      "start",
      "duration",
      "mediaStart",
      "volume",
      "fontSize",
      "color",
      "background",
      "x",
      "y",
      "motion",
      "opacity",
      "fit",
      "brightness",
      "saturation",
      "contrast",
    ]);
    requireValue(
      Object.keys(op).every((k) => keys.has(k)),
      "Unsupported property. Try a more specific change.",
    );
    if (op.op === "canvas") {
      requireValue(
        Object.keys(op).length === 2,
        "Canvas only supports duration.",
      );
      set(root, "data-duration", range(op.duration, 0.1, 86400));
      continue;
    }
    let el = byId.get(op.id);
    if (op.op === "addText") {
      requireValue(typeof op.text === "string", "A title needs text.");
      el = parseFragment('<p class="clip os-text" data-start="0"></p>')
        .childNodes[0];
      set(el, "id", "title-" + randomUUID().slice(0, 8));
      set(el, "data-track-index", ++lane);
      set(
        el,
        "data-duration",
        Number(get(root, "data-duration")) - (op.start ?? 0),
      );
      el.parentNode = root;
      root.childNodes.push(el);
      byId.set(get(el, "id"), el);
    } else {
      requireValue(el, "That layer is missing. Refresh Studio and try again.");
      if (op.op === "remove") {
        requireValue(
          Object.keys(op).length === 2,
          "Remove only accepts a layer id.",
        );
        el.parentNode.childNodes = el.parentNode.childNodes.filter(
          (n) => n !== el,
        );
        byId.delete(op.id);
        continue;
      }
      requireValue(op.op === "edit", "Unknown operation.");
    }
    const media = ["video", "audio"].includes(el.tagName);
    const length = Number(get(root, "data-duration"));
    const start = op.start ?? Number(get(el, "data-start") || 0);
    const duration = op.duration ?? Number(get(el, "data-duration"));
    if (op.op === "addText" || "start" in op || "duration" in op) {
      range(start, 0, length);
      range(duration, 0.01, length - start + 0.00001);
      set(el, "data-start", start);
      set(el, "data-duration", duration);
    }
    if ("mediaStart" in op || "volume" in op) {
      requireValue(media, "Select a video or audio layer for this edit.");
      if ("mediaStart" in op)
        set(el, "data-media-start", range(op.mediaStart, 0, 86400));
      if ("volume" in op) set(el, "data-volume", range(op.volume, 0, 1));
    }
    if ("text" in op) {
      requireValue(
        textOnly(el) &&
          typeof op.text === "string" &&
          op.text.trim() &&
          op.text.length <= 600,
        "Select a plain text layer and enter 1–600 characters.",
      );
      el.childNodes = [{ nodeName: "#text", value: op.text, parentNode: el }];
    }
    for (const field of ["color", "background"]) {
      if (field in op) {
        requireValue(
          typeof op[field] === "string" &&
            /^(#[0-9a-f]{6}([0-9a-f]{2})?|transparent)$/i.test(op[field]),
          "Use a hex color.",
        );
        style(
          el,
          field === "background" ? "background-color" : "color",
          op[field],
        );
      }
    }
    if ("fontSize" in op)
      style(el, "font-size", range(op.fontSize, 8, 600) + "px");
    if ("opacity" in op) style(el, "opacity", range(op.opacity, 0, 1));
    if ("x" in op) style(el, "left", range(op.x, 0, 100) + "%");
    if ("y" in op) style(el, "top", range(op.y, 0, 100) + "%");
    if ("fit" in op) {
      requireValue(["contain", "cover"].includes(op.fit), "Unknown fit.");
      style(el, "object-fit", op.fit);
    }
    const filters = {
      brightness: "brightness",
      contrast: "contrast",
      saturation: "saturate",
    };
    if (Object.keys(filters).some((k) => k in op)) {
      const current = get(el, "style") || "";
      style(
        el,
        "filter",
        Object.entries(filters)
          .map(([field, fn]) => {
            const old = current.split(fn + "(")[1]?.split(")")[0];
            return (
              fn +
              "(" +
              range(op[field] ?? (old === undefined ? 1 : Number(old)), 0, 3) +
              ")"
            );
          })
          .join(" "),
      );
    }
    if ("motion" in op) {
      requireValue(
        textOnly(el) && ["none", "rise", "pop", "slide"].includes(op.motion),
        "Motion requires a text layer and a supported animation.",
      );
      set(el, "data-os-motion", op.motion);
    }
  }
  const result = serialize(doc);
  requireValue(byId.size > 0, "Keep at least one layer in the composition.");
  for (const node of byId.values()) {
    const end =
      Number(get(node, "data-start") || 0) + Number(get(node, "data-duration"));
    requireValue(
      end <= Number(get(root, "data-duration")) + 0.00001,
      "A layer extends beyond the composition. Try trimming the timeline instead.",
    );
  }
  requireValue(
    result !== serialize(parse(html)),
    "The requested edit would make no change.",
  );
  return result;
}

export function composition({ width, height, duration, source, audio }) {
  range(duration, 0.1, 86400);
  range(width, 16, 8192);
  range(height, 16, 8192);
  requireValue(
    !source || /^source\.(mp4|mov|webm|m4v)$/.test(source),
    "Unsupported video.",
  );
  const base = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>OpenShorts</title>
<script src="assets/gsap.min.js"></script>
<style>
@font-face { font-family:OpenShorts;src:url("assets/bold.ttf");font-weight:700 }
body { margin:0;background:#101115 }
#root { position:relative;width:${width}px;height:${height}px;overflow:hidden;background:#101115 }
video { position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain }
.os-text { position:absolute;margin:0;left:50%;top:50%;translate:-50% -50%;width:max-content;max-width:86%;box-sizing:border-box;padding:.14em .28em;white-space:pre-wrap;overflow-wrap:anywhere;text-align:center;color:#fff;font:700 ${Math.round(Math.max(16, Math.min(width, height) * 0.075))}px/1.1 OpenShorts,sans-serif;text-shadow:0 .04em .14em #0009 }
</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-width="${width}" data-height="${height}" data-duration="${duration}">
${source ? `<video id="footage" class="clip" src="assets/${source}" playsinline ${audio ? 'data-has-audio="true"' : "muted"} data-start="0" data-duration="${duration}" data-track-index="0"></video>` : `<p id="title" class="clip os-text" data-start="0" data-duration="${duration}" data-track-index="1">Your title</p>`}
</div>
<script>
const root=document.getElementById("root");
const tl=gsap.timeline({paused:true});
tl.to({}, {duration:Number(root.dataset.duration)},0);
const moves={rise:{y:70},slide:{x:-120},pop:{scale:.25}};
for (const el of root.querySelectorAll("[data-os-motion]")){
  const from=moves[el.dataset.osMotion];
  if(from) tl.from(el,{...from,duration:Math.min(.5,Number(el.dataset.duration)/2),ease:"power3.out"},Number(el.dataset.start));
}
window.__timelines=window.__timelines||{};
window.__timelines.main=tl;
</script></body></html>`;
  return base;
}
