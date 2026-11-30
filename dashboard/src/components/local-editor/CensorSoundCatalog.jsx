import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "../ui";
import { CENSOR_SOUND_OPTIONS } from "./subtitleCensoring";

const CensorSoundCatalog = ({ value, onChange }) => {
  const previewRef = useRef(null);
  const [playingId, setPlayingId] = useState(null);

  useEffect(
    () => () => {
      previewRef.current?.pause();
    },
    [],
  );

  const stopPreview = () => {
    const current = previewRef.current;
    if (current) {
      current.onended = null;
      current.pause();
      current.currentTime = 0;
      previewRef.current = null;
    }
    setPlayingId(null);
  };

  const previewSound = async (sound) => {
    if (playingId === sound.id) {
      stopPreview();
      return;
    }

    stopPreview();
    const preview = new Audio(sound.previewSrc);
    previewRef.current = preview;
    preview.onended = () => {
      if (previewRef.current === preview) {
        previewRef.current = null;
        setPlayingId(null);
      }
    };
    setPlayingId(sound.id);
    try {
      await preview.play();
    } catch {
      if (previewRef.current === preview) {
        previewRef.current = null;
        setPlayingId(null);
      }
    }
  };

  return (
    <div
      className="mt-1.5 space-y-2"
      role="radiogroup"
      aria-label="Censor sound catalog"
    >
      {CENSOR_SOUND_OPTIONS.map((sound) => {
        const selected = value === sound.id;
        const playing = playingId === sound.id;
        return (
          <div
            key={sound.id}
            className={`rounded-md border p-2 transition-colors ${
              selected
                ? "border-amber-300/40 bg-amber-300/[.06]"
                : "border-border bg-transparent"
            }`}
          >
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="radio"
                name="local-editor-censor-sound"
                value={sound.id}
                aria-label={sound.label}
                checked={selected}
                onChange={() => onChange(sound.id)}
                className="mt-0.5 accent-amber-300"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-foreground">
                  {sound.label}
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-muted-foreground">
                  {sound.description}
                </span>
              </span>
            </label>
            <Button
              variant="ghost"
              type="button"
              aria-label={`${playing ? "Stop" : "Preview"} ${sound.label}`}
              onClick={() => previewSound(sound)}
              className="mt-1 flex h-7 w-full items-center justify-center gap-1.5 px-2 text-[10px] text-muted-foreground hover:text-foreground"
            >
              {playing ? <Pause size={12} /> : <Play size={12} />}
              {playing ? "Stop preview" : "Preview"}
            </Button>
          </div>
        );
      })}
    </div>
  );
};

export default CensorSoundCatalog;
