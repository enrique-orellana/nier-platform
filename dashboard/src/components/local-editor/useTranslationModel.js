import { createContext, useContext, useState } from "react";
import { OPENROUTER_BASE_URL } from "../../lib/aiProvider";
import { getLocalAiHeaders } from "./localEditorAi";

export const TranslationModels = createContext({});
export const translationProviders = {
  ollama: "Ollama · Local",
  "openai-codex": "OpenAI Codex (ChatGPT)",
  openrouter: "OpenRouter",
  gemini: "Gemini",
  lmstudio: "LM Studio",
};

const storageKey = "subtitle_translation_v1";
function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!Object.hasOwn(translationProviders, saved?.provider)) return {};
    if (
      Object.values(saved.models || {}).some(
        (value) => typeof value !== "string",
      )
    )
      return {};
    return saved;
  } catch {
    return {};
  }
}

export function useTranslationModel() {
  const {
    ollamaDiscovery,
    ollamaBaseUrl,
    codexModels,
    lmStudioModels,
    aiProvider,
    aiTextModel,
    aiTextEffort,
  } = useContext(TranslationModels);
  const [prefs, setPrefs] = useState(loadPreferences);
  const configured =
    aiProvider || localStorage.getItem("ai_provider_v1") || "gemini";
  const provider = prefs.provider || configured;
  const isConfigured = provider === configured;
  const isCodex = provider === "openai-codex";
  const local = provider === "ollama";
  const catalog = local ? ollamaDiscovery : isCodex ? codexModels : null;
  const models = local
    ? (catalog?.models || []).filter((m) => !/cloud/i.test(m.id))
    : catalog?.models ||
      (provider === "lmstudio" && isConfigured
        ? lmStudioModels?.textModels
        : []) ||
      [];
  const fromSettings =
    isConfigured && (aiTextModel || localStorage.getItem("ai_text_model_v1"));
  const preferred =
    prefs.models?.[provider] ?? (fromSettings || (isConfigured ? "auto" : ""));
  const model =
    preferred && preferred !== "auto"
      ? preferred
      : local
        ? ""
        : isCodex
          ? codexModels?.defaultModel || ""
          : preferred;
  const selected = models.find((m) => m.id === model);
  const efforts = isCodex ? selected?.efforts || [] : [];
  const requestedEffort =
    prefs.efforts?.[model] ??
    (model === fromSettings &&
      (aiTextEffort || localStorage.getItem("ai_text_effort_v1")));
  const effort = efforts.find((e) => e.id === requestedEffort)?.id || "auto";
  const useCatalog = local || isCodex || models.length > 0;
  let issue = "";
  if (!isConfigured && !local && !isCodex) {
    issue =
      "Configure " + translationProviders[provider] + " in Settings first.";
  } else if (useCatalog && !selected) {
    issue = catalog?.loading
      ? "Loading models…"
      : !models.length
        ? "No models available. Check the connection in Settings."
        : model
          ? "This model is unavailable. Choose another."
          : "Choose a model.";
  } else if (local && !ollamaBaseUrl) {
    issue = "Configure the Ollama address in Settings.";
  } else if (!useCatalog && !model.trim()) {
    issue = "Enter a model ID.";
  }

  function save(next) {
    setPrefs(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  }

  function headers() {
    if (issue) throw new Error(issue);
    const result = {
      "X-AI-Provider": provider,
      "X-AI-Model": model.trim() || "auto",
    };
    if (local) return { ...result, "X-AI-Base-Url": ollamaBaseUrl };
    if (isCodex) return { ...result, "X-AI-Reasoning-Effort": effort };
    const global = getLocalAiHeaders();
    if (global["X-AI-Provider"] !== configured)
      throw new Error(
        "AI settings changed. Reopen the editor before translating.",
      );
    if (provider === "openrouter")
      result["X-AI-Base-Url"] = OPENROUTER_BASE_URL;
    if (provider === "lmstudio") {
      if (global["X-AI-Base-Url"])
        result["X-AI-Base-Url"] = global["X-AI-Base-Url"];
      return result;
    }
    const key = provider === "gemini" ? "X-Gemini-Key" : "X-AI-Api-Key";
    if (global[key]) result[key] = global[key];
    return result;
  }

  return {
    provider,
    model,
    models,
    effort,
    efforts,
    useCatalog,
    issue,
    headers,
    setProvider: (value) => save({ ...prefs, provider: value }),
    setModel: (value) =>
      save({
        ...prefs,
        provider,
        models: { ...prefs.models, [provider]: value },
      }),
    setEffort: (value) =>
      save({
        ...prefs,
        provider,
        models: { ...prefs.models, [provider]: model },
        efforts: { ...prefs.efforts, [model]: value },
      }),
  };
}
