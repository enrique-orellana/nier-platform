import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { composition, edit, describe, InputError } from "./composition.mjs";
import { projectStore } from "./projects.mjs";

const html = composition({
  width: 360,
  height: 640,
  duration: 3,
  source: "source.mp4",
  audio: true,
});

test("trim offsets footage and clips text across the cut, preserving earlier filters", () => {
  const scene = describe(
    edit(html, {
      operations: [
        { op: "addText", text: "Cut me", duration: 0.5 },
        { op: "addText", text: "Keep me", start: 0.7, duration: 2 },
        { op: "edit", id: "footage", saturation: 0 },
        { op: "trim", start: 1, duration: 1.5 },
        { op: "edit", id: "footage", brightness: 1.2 },
      ],
    }),
  );
  assert.equal(scene.duration, 1.5);
  assert.equal(scene.clips.length, 2);
  assert.equal(scene.clips[0].mediaStart, 1);
  assert.match(scene.clips[0].style, /brightness\(1.2\).*saturate\(0\)/);
  assert.equal(scene.clips[1].text, "Keep me");
  assert.equal(scene.clips[1].start, 0);
  assert.equal(scene.clips[1].duration, 1.5);
});

test("treat model text as text and reject unsafe or invalid plans", () => {
  const text = "</p><script>doSomething()</script>";
  const updated = edit(html, { operations: [{ op: "addText", text }] });
  assert.ok(!updated.includes(text));
  assert.equal(describe(updated).clips[1].text, text);
  for (const op of [
    { op: "edit", id: "footage", src: "file:///example" },
    { op: "edit", id: "footage", brightness: Infinity },
    { op: "addText", text: "text", color: "#FFFFFF;background:url(x)" },
    { op: "addText", text: "text", motion: "constructor" },
    { op: "trim", start: 1, duration: 3 },
    { op: "trim", start: 0, duration: 2, code: "extra" },
    { op: "canvas", duration: 1 },
    { op: "remove", id: "footage" },
  ])
    assert.throws(() => edit(html, { operations: [op] }), InputError);
});

function store(t) {
  const root = mkdtempSync(join(tmpdir(), "openshorts-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, workspace: projectStore(root) };
}
test("reject path traversal, clean broken imports and never expose partial projects", async (t) => {
  const { root, workspace } = store(t);
  assert.equal(workspace.resolveProject("../outside"), null);
  await assert.rejects(
    workspace.create("video.mp4", Readable.from(["not a video"])),
    InputError,
  );
  assert.deepEqual(readdirSync(root), []);
});
test("atomic edits, versioned undo, and protection for manual changes", async (t) => {
  const { workspace } = store(t);
  const { id, dir } = await workspace.create("Test", null);
  const original = workspace.context(id);
  const path = join(dir, "index.html");
  const before = readFileSync(path, "utf8");
  const op = { op: "edit", id: "title", text: "Changed" };
  assert.throws(
    () =>
      workspace.update(id, original.version, {
        operations: [op, { op: "unknown" }],
      }),
    InputError,
  );
  assert.equal(readFileSync(path, "utf8"), before);
  const after = workspace.update(id, original.version, { operations: [op] });
  assert.equal(after.canUndo, true);
  assert.throws(
    () => workspace.update(id, original.version, { operations: [op] }),
    InputError,
  );
  workspace.update(id, after.version, null, true);
  assert.equal(readFileSync(path, "utf8"), before);
  workspace.update(id, original.version, { operations: [op] });
  writeFileSync(path, before + "<!-- manual -->");
  assert.equal(workspace.context(id).canUndo, false);
  assert.throws(
    () => workspace.update(id, workspace.context(id).version, null, true),
    InputError,
  );
  assert.equal(readFileSync(path, "utf8"), before + "<!-- manual -->");
});
