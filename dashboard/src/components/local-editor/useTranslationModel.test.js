import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useTranslationModel } from "./useTranslationModel";

afterEach(() => localStorage.clear());

it("requires a configured OpenRouter provider before using a cloud key", () => {
  localStorage.setItem("ai_provider_v1", "openai-codex");
  localStorage.setItem("gemini_key", "unrelated");
  const { result } = renderHook(useTranslationModel);
  act(() => result.current.setProvider("openrouter"));
  act(() => result.current.setModel("example/text-model"));
  expect(() => result.current.headers()).toThrow(/Configure OpenRouter/);
});

it("does not copy a global cloud key to the LM Studio endpoint", () => {
  localStorage.setItem("ai_provider_v1", "lmstudio");
  localStorage.setItem("ai_base_url_v1", "http://localhost:1234");
  localStorage.setItem("ai_api_key_v1", "unrelated");
  const { result } = renderHook(useTranslationModel);
  act(() => result.current.setModel("local-7b"));
  expect(result.current.headers()).toEqual({
    "X-AI-Provider": "lmstudio",
    "X-AI-Model": "local-7b",
    "X-AI-Base-Url": "http://localhost:1234",
  });
});

it("uses a custom model ID for the configured provider and keeps its endpoint", () => {
  localStorage.setItem("ai_provider_v1", "openrouter");
  localStorage.setItem("ai_api_key_v1", "sk-or-test");
  const { result } = renderHook(useTranslationModel);
  act(() => result.current.setModel("example/my-model"));
  expect(result.current.headers()).toEqual({
    "X-AI-Provider": "openrouter",
    "X-AI-Model": "example/my-model",
    "X-AI-Base-Url": "https://openrouter.ai/api/v1",
    "X-AI-Api-Key": "sk-or-test",
  });
});
