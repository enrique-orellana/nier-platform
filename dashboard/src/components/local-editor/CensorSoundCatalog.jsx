import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button, NativeSelect } from "../ui";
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

  const selectedSound =
    CENSOR_SOUND_OPTIONS.find((sound) => sound.id === value) ??
    CENSOR_SOUND_OPTIONS[0];
  const isPlaying = playingId === selectedSound?.id;
  const changeSound = (event) => {
    stopPreview();
    onChange(event.target.value);
  };

  return (
    <div className="space-y-1.5">
      <label
        htmlFor="local-editor-censor-sound"
        className="block text-xs font-medium text-foreground"
      >
        Censor sound
      </label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <NativeSelect
            id="local-editor-censor-sound"
            aria-label="Censor sound"
            value={selectedSound?.id ?? ""}
            onChange={changeSound}
            className="border-white/10 bg-zinc-900 text-xs text-foreground focus-visible:ring-amber-200/40"
          >
            {CENSOR_SOUND_OPTIONS.map((sound) => (
              <option key={sound.id} value={sound.id}>
                {sound.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        {selectedSound && (
          <Button
            variant="outline"
            type="button"
            aria-label={`${isPlaying ? "Stop" : "Preview"} ${selectedSound.label}`}
            aria-pressed={isPlaying}
            onClick={() => previewSound(selectedSound)}
            className="h-9 shrink-0 gap-1.5 border-white/10 bg-white/[.03] px-3 text-xs text-foreground hover:bg-white/[.08]"
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            {isPlaying ? "Stop" : "Preview"}
          </Button>
        )}
      </div>
      {selectedSound && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {selectedSound.description}
        </p>
      )}
    </div>
  );
};

export default CensorSoundCatalog;
