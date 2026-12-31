import { cp, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

export function browserDefines(
  env: Record<string, string | undefined>,
): Record<string, string> {
  // Only expose the dashboard's public settings. Bun also loads local .env files.
  const keys = [
    "VITE_OPENSHORTS_DESKTOP",
    "VITE_API_URL",
    "VITE_ENCRYPTION_KEY",
    "VITE_AI_BASE_URL",
    "VITE_AI_QUALITY_PRESET",
    "VITE_AI_PROVIDER",
    "VITE_AI_MODEL",
    "VITE_AI_ANALYZE_MODEL",
    "VITE_AI_VISION_MODEL",
    "VITE_AI_IMAGE_MODEL",
  ];
  return {
    "process.env.NODE_ENV": '"production"',
    ...Object.fromEntries(
      keys.map((key) => [
        "import.meta.env." + key,
        JSON.stringify(env[key] ?? ""),
      ]),
    ),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { outDir: { type: "string", default: "dist" } },
  });
  const outdir = resolve(values.outDir);
  const result = await Bun.build({
    entrypoints: ["./src/main.jsx"],
    target: "browser",
    splitting: true,
    minify: true,
    publicPath: "/",
    external: ["/fonts/*"],
    naming: {
      entry: "assets/[name]-[hash].[ext]",
      chunk: "assets/[name]-[hash].[ext]",
      asset: "assets/[name]-[hash].[ext]",
    },
    define: browserDefines(process.env),
    plugins: [
      {
        name: "dashboard-styles",
        setup(build) {
          build.onLoad({ filter: /index\.css$/ }, async ({ path }) => {
            const css = await postcss([tailwindcss(), autoprefixer()]).process(
              await Bun.file(path).text(),
              { from: path },
            );
            return { contents: css.css, loader: "css" };
          });
        },
      },
    ],
  });
  const entry = result.outputs.find(
    (output) => output.kind === "entry-point" && output.path.endsWith(".js"),
  );
  const styles = result.outputs.filter((output) =>
    output.path.endsWith(".css"),
  );
  if (!entry || !styles.length)
    throw Error("Missing dashboard script or stylesheet");
  const assetUrl = (output: Bun.BuildArtifact) =>
    "/" + output.path.replace(/^\.\//, "");
  const html = (await Bun.file("index.html").text())
    .replace("/src/main.jsx", assetUrl(entry))
    .replace(
      "</head>",
      styles
        .map((css) => `<link rel="stylesheet" href="${assetUrl(css)}">`)
        .join("\n") + "\n</head>",
    );
  // Publish the entry document last so a failed bundle leaves the old app usable.
  await mkdir(join(outdir, "assets"), { recursive: true });
  await cp("public", outdir, { recursive: true });
  await Promise.all(
    result.outputs.map((output) =>
      Bun.write(join(outdir, output.path), output),
    ),
  );
  await Bun.write(join(outdir, "index.html"), html);
  console.log(`Built ${result.outputs.length} assets in ${outdir}`);
}
