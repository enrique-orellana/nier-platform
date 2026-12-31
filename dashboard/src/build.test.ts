// @vitest-environment node
import { expect, test } from "bun:test";
import { browserDefines } from "../build";

test("the browser receives only approved settings as string literals", () => {
  const value = 'https://localhost/"quoted"';
  const defines = browserDefines({
    VITE_API_URL: value,
    VITE_OPENSHORTS_DESKTOP: "1",
    VITE_UNKNOWN_SECRET: "private",
    DATABASE_URL: "private",
  });
  expect(defines["import.meta.env.VITE_API_URL"]).toBe(JSON.stringify(value));
  expect(defines["import.meta.env.VITE_OPENSHORTS_DESKTOP"]).toBe('"1"');
  expect(JSON.stringify(defines)).not.toContain("private");
  expect(defines["import.meta.env.VITE_AI_MODEL"]).toBe('""');
});
