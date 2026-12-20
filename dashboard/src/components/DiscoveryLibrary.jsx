import { useLayoutEffect, useRef } from "react";
import {
  ChevronRight,
  ChevronLeft,
  Star,
  Image,
  Film,
  Scissors,
  Files,
  X,
  Check,
  Plus,
} from "lucide-react";

function folderStyle(name) {
  if (/^(clips?|cortes?|reels?|shorts?)$/i.test(name))
    return ["mint", Scissors];
  if (/^(fotos?|photos?|imágenes|images?)$/i.test(name))
    return ["amber", Image];
  if (/^(vídeos?|videos?|películas?|movies?)$/i.test(name))
    return ["iris", Film];
  return ["blue", Files];
}

export function FolderTile({ name, path, favorite, open, onFavorite }) {
  const [tone, Icon] = folderStyle(name);
  return (
    <article className="nc-folder-card" data-tone={tone}>
      <button className="nc-folder" onClick={open} title={path || name}>
        <span className="nc-art" aria-hidden="true">
          <span className="nc-jacket">
            <span className="nc-sheet" />
            <span className="nc-sheet" />
            <span className="nc-cover">
              <Icon size={28} strokeWidth={1.8} />
            </span>
          </span>
        </span>
        <span className="nc-caption">
          <span>
            {name}
            {path && <small className="nc-favorite-path">{path}</small>}
          </span>
          <ChevronRight size={16} />
        </span>
      </button>
      <button
        className="nc-icon nc-pin"
        aria-label={"Favorito: " + (path || name)}
        title={favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
        aria-pressed={favorite}
        onClick={onFavorite}
      >
        <Star size={16} fill={favorite ? "currentColor" : "none"} />
      </button>
    </article>
  );
}

export function DiscoveryDialog({
  title,
  onClose,
  children,
  className = "",
  busy = false,
}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className={"nc-dialog " + className}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="nc-dialog-inner">
        <div className="nc-dialog-title">
          <h2 title={title}>{title}</h2>
          <button
            className="nc-icon"
            disabled={busy}
            aria-label="Cerrar"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ClipPreview({ files, playing, play, selected, pick, src }) {
  const index = files.indexOf(playing);
  const checked = selected.includes(playing);
  return (
    <DiscoveryDialog
      title={playing.split("/").pop()}
      className="nc-player"
      onClose={() => play("")}
    >
      <video key={playing} src={src} autoPlay controls playsInline />
      <div className="nc-row nc-transport">
        <button
          aria-label="Vídeo anterior"
          disabled={index <= 0}
          onClick={() => play(files[index - 1])}
        >
          <ChevronLeft size={18} />
        </button>
        <span>
          {index + 1} / {files.length}
        </span>
        <button
          aria-label="Vídeo siguiente"
          disabled={index < 0 || index === files.length - 1}
          onClick={() => play(files[index + 1])}
        >
          <ChevronRight size={18} />
        </button>
        <button
          className={checked ? "" : "nc-primary"}
          aria-pressed={checked}
          onClick={() => pick(playing, false)}
        >
          {checked ? <Check size={16} /> : <Plus size={16} />}
          {checked ? "Quitar de la selección" : "Seleccionar vídeo"}
        </button>
      </div>
    </DiscoveryDialog>
  );
}
