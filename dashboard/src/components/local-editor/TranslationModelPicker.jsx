import { Input, NativeSelect } from "../ui";
import { translationProviders } from "./useTranslationModel";

export default function TranslationModelPicker({ selection, disabled }) {
  const {
    provider,
    model,
    models,
    effort,
    efforts,
    useCatalog,
    issue,
    setProvider,
    setModel,
    setEffort,
  } = selection;
  const field = "min-w-0 space-y-1.5 text-xs font-medium text-muted-foreground";
  return (
    <fieldset disabled={disabled} className="space-y-2 min-w-0">
      <div className="grid gap-2">
        <label className={field}>
          Provider
          <NativeSelect
            className="w-full"
            aria-label="Translation provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            {Object.entries(translationProviders).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={field}>
          Model
          {useCatalog ? (
            <NativeSelect
              className="w-full"
              aria-label="Translation model"
              title={model}
              value={model}
              onChange={(event) => setModel(event.target.value)}
            >
              {!models.some((m) => m.id === model) && (
                <option disabled value={model}>
                  {model || "Choose a model"}
                </option>
              )}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
            </NativeSelect>
          ) : (
            <Input
              className="w-full"
              aria-label="Translation model"
              value={model}
              placeholder={
                provider === "openrouter" ? "Provider/model ID" : "Model ID"
              }
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setModel(event.target.value)}
            />
          )}
        </label>
      </div>
      {efforts.length > 0 && (
        <label className={"block " + field}>
          Reasoning effort
          <NativeSelect
            className="w-full"
            aria-label="Translation reasoning effort"
            value={effort}
            onChange={(event) => setEffort(event.target.value)}
          >
            <option value="auto">Auto</option>
            {efforts.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <p role="status" className="text-xs text-muted-foreground">
        {issue ||
          (provider === "ollama"
            ? "Ollama processes subtitle text locally."
            : provider === "lmstudio"
              ? "Subtitle text goes to your LM Studio server."
              : "Subtitle text goes to " +
                translationProviders[provider] +
                ". Usage limits or costs may apply.")}
      </p>
    </fieldset>
  );
}
