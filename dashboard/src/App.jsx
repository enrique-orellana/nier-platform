import Discovery from "./components/Discovery";
import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  FileVideo,
  Clapperboard,
  Sparkles,
  Youtube,
  Instagram,
  Share2,
  LogOut,
  ChevronDown,
  Check,
  Activity,
  Cpu,
  LayoutDashboard,
  Settings,
  PlusCircle,
  History,
  Menu,
  X,
  Terminal,
  Shield,
  Globe,
  RotateCcw,
  Calendar,
  AlertTriangle,
  KeyRound,
  Bot,
  FolderOpen,
  Scissors,
  Loader2,
  PanelLeft,
} from "lucide-react";
import MediaInput from "./components/MediaInput";
import ProcessingAnimation from "./components/ProcessingAnimation";
// import Gallery from './components/Gallery';
import ScheduleWeekModal from "./components/ScheduleWeekModal";
import AudioSettingsPanel from "./components/AudioSettingsPanel";
import DesktopServices from "./components/DesktopServices";
import { desktop } from "./desktop";
import AISettingsPanel from "./components/AISettingsPanel";
import AIAgentPage from "./components/AIAgentPage";
import { TranslationModels } from "./components/local-editor/useTranslationModel";
import {
  getLocalTranscriptionLanguage,
  setLocalTranscriptionLanguage,
  TRANSCRIPTION_LANGUAGE_CHANGE_EVENT,
} from "./components/local-editor/localEditorAi";
const ResultCard = React.lazy(() => import("./components/ResultCard"));
const ProjectLibrary = React.lazy(() => import("./components/ProjectLibrary"));
const LocalEditorTab = React.lazy(
  () => import("./components/local-editor/LocalEditorTab"),
);
const HyperFramesStudio = React.lazy(
  () => import("./components/HyperFramesStudio"),
);
const PerformanceDashboard = React.lazy(
  () => import("./components/PerformanceDashboard"),
);
import {
  Button,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useSidebar,
} from "./components/ui";

import {
  pickLmStudioModel,
  pickProviderAfterDiscoveryFailure,
} from "./lib/lmStudio";
import {
  codexPollState,
  normalizeCodexModels,
  normalizeCodexStatus,
  pickCodexEffort,
  pickCodexModel,
} from "./lib/openaiCodex";
import { getApiUrl, localModelUrl } from "./config";
import { sendToStudio } from "./studio";
import { getHyperFramesImport } from "./lib/hyperframesMedia";
import {
  OPENROUTER_BASE_URL,
  requiresAiApiKey,
  resolveAiBaseUrl,
  shouldForwardApiKey,
} from "./lib/aiProvider";
import {
  buildEditorPath,
  buildProjectPath,
  getPathForTab,
  parseRoute,
} from "./routing";
import { buildProcessRequest } from "./lib/processRequest";
import { activeClipRenderJobs } from "./lib/clipRenderJobs";

// Enhanced "Encryption" using XOR + Base64 with a Salt
// This is better than plain Base64 but still client-side.
const SECRET_KEY =
  import.meta.env.VITE_ENCRYPTION_KEY || "OpenShorts-Static-Salt-Change-Me";
const ENCRYPTION_PREFIX = "ENC:";

const encrypt = (text) => {
  if (!text) return "";
  try {
    const xor = text
      .split("")
      .map((c, i) =>
        String.fromCharCode(
          c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length),
        ),
      )
      .join("");
    return ENCRYPTION_PREFIX + btoa(xor);
  } catch (e) {
    console.error("Encryption failed", e);
    return text;
  }
};

const decrypt = (text) => {
  if (!text) return "";
  if (text.startsWith(ENCRYPTION_PREFIX)) {
    try {
      const raw = text.slice(ENCRYPTION_PREFIX.length);
      // Check if it's plain base64 or our custom XOR (simple try)
      const xor = atob(raw);
      const result = xor
        .split("")
        .map((c, i) =>
          String.fromCharCode(
            c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length),
          ),
        )
        .join("");
      return result;
    } catch {
      // Fallback if decryption fails (might be old plain text)
      return "";
    }
  }
  // Backward compatibility: If no prefix, assume old plain text (or return empty if you want to force re-login)
  // For migration: Return text as is, so it populates the field, and next save will encrypt it.
  return text;
};

// Simple TikTok icon sine Lucide might not have it or it varies
const TikTokIcon = ({ size = 16, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
  >
    <path d="M19.589 6.686a4.793 4.793 0 0 1-3.77-4.245V2h-3.445v13.672a2.896 2.896 0 0 1-5.201 1.743l-.002-.001.002.001a2.895 2.895 0 0 1 3.183-4.51v-3.5a6.329 6.329 0 0 0-5.394 10.692 6.33 6.33 0 0 0 10.857-4.424V8.687a8.182 8.182 0 0 0 4.773 1.526V6.79a4.831 4.831 0 0 1-1.003-.104z" />
  </svg>
);

const UserProfileSelector = ({ profiles, selectedUserId, onSelect }) => {
  const [isOpen, setIsOpen] = useState(false);

  if (!profiles || profiles.length === 0) return null;

  const selectedProfile =
    profiles.find((p) => p.username === selectedUserId) || profiles[0];

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="flex min-w-[180px] items-center justify-between rounded-lg border border-white/10 bg-surface px-3 py-2 text-sm text-zinc-300 transition-colors hover:bg-white/5"
        >
          <span className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-primary to-purple-600 text-[10px] font-bold text-white">
              {selectedProfile?.username?.substring(0, 1).toUpperCase() || "U"}
            </span>
            <span className="max-w-[100px] truncate font-medium text-white">
              {selectedProfile?.username || "Select User"}
            </span>
          </span>
          <ChevronDown
            size={14}
            className={`text-zinc-500 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className="max-h-60 w-64 overflow-y-auto custom-scrollbar"
      >
        {profiles.map((profile) => (
          <DropdownMenuItem
            key={profile.username}
            onSelect={() => {
              onSelect(profile.username);
              setIsOpen(false);
            }}
            className="flex w-full justify-between border-b border-white/5 px-4 py-3 text-left last:border-0 focus:bg-white/5"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-gradient-to-br from-primary/20 to-purple-500/20 text-xs font-bold text-white">
                {profile.username.substring(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-zinc-200">
                  {profile.username}
                </span>
                <span className="mt-0.5 flex gap-2">
                  <span
                    className={`flex items-center gap-1 text-[10px] ${profile.connected.includes("tiktok") ? "text-zinc-300" : "text-zinc-600"}`}
                  >
                    <TikTokIcon size={10} />
                  </span>
                  <span
                    className={`flex items-center gap-1 text-[10px] ${profile.connected.includes("instagram") ? "text-pink-400" : "text-zinc-600"}`}
                  >
                    <Instagram size={10} />
                  </span>
                  <span
                    className={`flex items-center gap-1 text-[10px] ${profile.connected.includes("youtube") ? "text-red-400" : "text-zinc-600"}`}
                  >
                    <Youtube size={10} />
                  </span>
                </span>
              </span>
            </span>
            {selectedUserId === profile.username && (
              <Check size={14} className="shrink-0 text-primary" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const SESSION_KEY = "openshorts_session";
const SESSION_MAX_AGE = 3600000; // 1 hour (matches server job retention)
const GEMINI_TEXT_MODEL = "gemini-2.5-flash";
const GEMINI_VISION_MODEL = "gemini-3.1-flash-image-preview";
const OPENROUTER_DEFAULT_MODEL = "openai/gpt-4o-mini";
const OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL = "openai/whisper-large-v3";
const CODEX_DEFAULT_MODEL = "gpt-6-luna";
const CODEX_DEFAULT_EFFORT = "high";
const normalizeQualityPreset = (value) => {
  const preset = (value || "").trim().toLowerCase();
  if (preset === "fast") return "lite";
  if (["lite", "balanced", "best", "custom"].includes(preset)) return preset;
  return "balanced";
};
const QUALITY_PRESETS = {
  gemini: {
    lite: {
      text: "gemini-2.5-flash-lite",
      analyze: "gemini-2.5-flash-lite",
      vision: "gemini-2.5-flash-lite",
      image: "gemini-2.5-flash-image",
    },
    balanced: {
      text: "gemini-2.5-flash",
      analyze: "gemini-2.5-flash",
      vision: "gemini-2.5-flash",
      image: "gemini-2.5-flash-image",
    },
    best: {
      text: "gemini-2.5-pro",
      analyze: "gemini-2.5-pro",
      vision: "gemini-2.5-pro",
      image: "gemini-2.5-flash-image",
    },
  },
};
const CONFIGURED_LMSTUDIO_BASE_URL = (
  import.meta.env.VITE_AI_BASE_URL || ""
).trim();
const CONFIGURED_AI_QUALITY_PRESET = (
  import.meta.env.VITE_AI_QUALITY_PRESET || "balanced"
).trim();
const DEFAULT_OLLAMA_BASE_URL = localModelUrl(
  "http://host.docker.internal:11434",
);

// Mock polling function
const pollJob = async (jobId) => {
  const res = await fetch(getApiUrl(`/api/status/${jobId}`));
  if (!res.ok) throw new Error("Status check failed");
  return res.json();
};

function App() {
  const [apiKey, setApiKey] = useState(
    () =>
      localStorage.getItem("ai_api_key_v1") ||
      localStorage.getItem("gemini_key") ||
      "",
  );
  const [aiProvider, setAiProvider] = useState(
    () =>
      localStorage.getItem("ai_provider_v1") ||
      import.meta.env.VITE_AI_PROVIDER ||
      "gemini",
  );
  const [aiBaseUrl, setAiBaseUrl] = useState(
    () =>
      localModelUrl(localStorage.getItem("ai_base_url_v1")) ||
      localModelUrl(CONFIGURED_LMSTUDIO_BASE_URL) ||
      "",
  );
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(
    () =>
      localModelUrl(localStorage.getItem("local_ollama_base_url_v1")) ||
      DEFAULT_OLLAMA_BASE_URL,
  );
  const [ollamaModel, setOllamaModel] = useState(
    () => localStorage.getItem("local_ollama_vision_model_v1") || "",
  );
  const [ollamaDiscovery, setOllamaDiscovery] = useState({
    available: false,
    models: [],
    visionModels: [],
    loading: false,
    error: "",
  });
  const [cloudConfig, setCloudConfig] = useState(null);
  const [clipAnalysisBackend, setClipAnalysisBackend] = useState("configured");
  const ollamaDiscoveryRequest = useRef(0);
  const updateOllamaBaseUrl = useCallback((baseUrl) => {
    ollamaDiscoveryRequest.current += 1;
    setOllamaBaseUrl(baseUrl);
    setOllamaDiscovery({
      available: false,
      models: [],
      visionModels: [],
      loading: false,
      error: "",
    });
  }, []);
  const [aiQualityPreset, setAiQualityPreset] = useState(() =>
    normalizeQualityPreset(
      localStorage.getItem("ai_quality_preset_v1") ||
        CONFIGURED_AI_QUALITY_PRESET ||
        "balanced",
    ),
  );
  const [aiTextModel, setAiTextModel] = useState(
    () =>
      localStorage.getItem("ai_text_model_v1") ||
      (aiProvider === "openai-codex"
        ? CODEX_DEFAULT_MODEL
        : import.meta.env.VITE_AI_MODEL || "auto"),
  );
  const [aiAnalyzeModel, setAiAnalyzeModel] = useState(
    () =>
      localStorage.getItem("ai_analyze_model_v1") ||
      (aiProvider === "openai-codex"
        ? CODEX_DEFAULT_MODEL
        : import.meta.env.VITE_AI_ANALYZE_MODEL || "auto"),
  );
  const [aiVisionModel, setAiVisionModel] = useState(
    () =>
      localStorage.getItem("ai_vision_model_v1") ||
      (aiProvider === "openai-codex"
        ? CODEX_DEFAULT_MODEL
        : import.meta.env.VITE_AI_VISION_MODEL || "auto"),
  );
  const [aiImageModel, setAiImageModel] = useState(
    () =>
      localStorage.getItem("ai_image_model_v1") ||
      import.meta.env.VITE_AI_IMAGE_MODEL ||
      "auto",
  );
  const [aiTextEffort, setAiTextEffort] = useState(
    () =>
      localStorage.getItem("ai_text_effort_v1") ||
      (aiProvider === "openai-codex" ? CODEX_DEFAULT_EFFORT : "auto"),
  );
  const [aiAnalyzeEffort, setAiAnalyzeEffort] = useState(
    () =>
      localStorage.getItem("ai_analyze_effort_v1") ||
      (aiProvider === "openai-codex" ? CODEX_DEFAULT_EFFORT : "auto"),
  );
  const [aiVisionEffort, setAiVisionEffort] = useState(
    () =>
      localStorage.getItem("ai_vision_effort_v1") ||
      (aiProvider === "openai-codex" ? CODEX_DEFAULT_EFFORT : "auto"),
  );
  const [transcriptionModel, setTranscriptionModel] = useState(
    () =>
      localStorage.getItem("ai_transcription_model_v1") ||
      OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL,
  );
  const [transcriptionLanguage, setTranscriptionLanguage] = useState(
    getLocalTranscriptionLanguage,
  );
  const handleTranscriptionLanguageChange = (nextLanguage) => {
    setTranscriptionLanguage(setLocalTranscriptionLanguage(nextLanguage));
  };
  useEffect(() => {
    const handleLocalTranscriptionLanguageChange = (event) => {
      setTranscriptionLanguage(event.detail || "auto");
    };
    window.addEventListener(
      TRANSCRIPTION_LANGUAGE_CHANGE_EVENT,
      handleLocalTranscriptionLanguageChange,
    );
    return () =>
      window.removeEventListener(
        TRANSCRIPTION_LANGUAGE_CHANGE_EVENT,
        handleLocalTranscriptionLanguageChange,
      );
  }, []);
  const [transcriptionOpenRouterProvider, setTranscriptionOpenRouterProvider] =
    useState(
      () =>
        localStorage.getItem("ai_transcription_openrouter_provider_v1") || "",
    );
  // Social API State - Load encrypted or plain
  const [uploadPostKey, setUploadPostKey] = useState(() => {
    const stored = localStorage.getItem("uploadPostKey_v3");
    if (stored) return decrypt(stored);
    return "";
  });
  // ElevenLabs API State - Load encrypted
  const [elevenLabsKey, setElevenLabsKey] = useState(() => {
    const stored = localStorage.getItem("elevenLabsKey_v1");
    if (stored) return decrypt(stored);
    return "";
  });

  const [uploadUserId, setUploadUserId] = useState(
    () => localStorage.getItem("uploadUserId") || "",
  );
  const [userProfiles, setUserProfiles] = useState([]); // List of {username, connected: []}
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [status, setStatus] = useState("idle"); // idle, processing, complete, error
  const [results, setResults] = useState(null);
  const [clipRenderJobs, setClipRenderJobs] = useState({});
  const [logs, setLogs] = useState([]);
  const [logsVisible, setLogsVisible] = useState(true);
  const [processingMedia, setProcessingMedia] = useState(null);
  const [route, setRoute] = useState(() => parseRoute());
  const activeTab = route.tab; // dashboard, settings, projects
  const [clipCount, setClipCount] = useState(() => {
    const stored = Number(localStorage.getItem("clip_count_v1"));
    return Number.isFinite(stored) && stored >= 1 && stored <= 15 ? stored : 6;
  });

  const [sessionRecovered, setSessionRecovered] = useState(false);
  const [showScheduleWeek, setShowScheduleWeek] = useState(false);

  const [lmStudioAvailable, setLmStudioAvailable] = useState(null);
  const [lmStudioModels, setLmStudioModels] = useState({
    textModels: [],
    visionModels: [],
  });
  const [codexStatus, setCodexStatus] = useState({
    connected: false,
    pending: false,
    requiresReconnect: false,
  });
  const [codexPending, setCodexPending] = useState(null);
  const [codexError, setCodexError] = useState("");
  const [codexModels, setCodexModels] = useState({
    models: [],
    defaultModel: "",
    loading: false,
    error: "",
    loaded: false,
  });

  useEffect(() => {
    let cancelled = false;

    fetch(getApiUrl("/api/ai/openai-codex/status"))
      .then((res) => {
        if (!res.ok)
          throw new Error("Unable to load ChatGPT connection status.");
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setCodexStatus(normalizeCodexStatus(data));
      })
      .catch((error) => {
        if (!cancelled) setCodexError(error.message);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const connectCodex = useCallback(async () => {
    setCodexError("");
    try {
      const res = await fetch(getApiUrl("/api/ai/openai-codex/connect"), {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.detail || "Unable to start ChatGPT connection.");

      setCodexPending({
        verificationUrl: data.verificationUrl,
        userCode: data.userCode,
        intervalSeconds: data.intervalSeconds,
      });
      setCodexStatus({
        connected: false,
        pending: true,
        requiresReconnect: false,
      });
      if (data.verificationUrl)
        window.open(data.verificationUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      setCodexStatus({
        connected: false,
        pending: false,
        requiresReconnect: true,
      });
      setCodexError(error.message);
    }
  }, []);

  useEffect(() => {
    if (!codexStatus.pending) return undefined;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(getApiUrl("/api/ai/openai-codex/poll"), {
          method: "POST",
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok)
          throw new Error(data.detail || "ChatGPT connection check failed.");

        const terminalState = codexPollState(data);
        if (terminalState) {
          setCodexStatus(terminalState);
          setCodexPending(null);
          if (data.status === "expired" || data.status === "error") {
            setCodexError(data.error || "ChatGPT connection expired.");
          }
        }
      } catch (error) {
        if (!cancelled) {
          setCodexStatus({
            connected: false,
            pending: false,
            requiresReconnect: true,
          });
          setCodexPending(null);
          setCodexError(error.message);
        }
      }
    };

    poll();
    const intervalMs = Math.max(
      1000,
      Number(codexPending?.intervalSeconds || 5) * 1000,
    );
    const timer = setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [codexStatus.pending, codexPending?.intervalSeconds]);

  const disconnectCodex = useCallback(async () => {
    setCodexError("");
    try {
      const res = await fetch(getApiUrl("/api/ai/openai-codex/disconnect"), {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.detail || "Unable to disconnect ChatGPT.");
      setCodexStatus(normalizeCodexStatus(data));
      setCodexPending(null);
    } catch (error) {
      setCodexError(error.message);
    }
  }, []);

  const refreshCodexModels = useCallback(async () => {
    setCodexModels((current) => ({ ...current, loading: true, error: "" }));
    try {
      const res = await fetch(getApiUrl("/api/ai/openai-codex/models"), {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(
          data.detail || "Unable to load available Codex models.",
        );
      const catalog = normalizeCodexModels(data);
      setCodexModels({ ...catalog, loading: false, error: "", loaded: true });
    } catch (error) {
      setCodexModels((current) => ({
        ...current,
        loading: false,
        error: error.message,
        loaded: true,
      }));
    }
  }, []);

  useEffect(() => {
    if (!codexStatus.connected) {
      setCodexModels({
        models: [],
        defaultModel: "",
        loading: false,
        error: "",
        loaded: false,
      });
      return undefined;
    }

    refreshCodexModels();
    return undefined;
  }, [codexStatus.connected, refreshCodexModels]);

  useEffect(() => {
    if (
      aiProvider !== "openai-codex" ||
      !codexStatus.connected ||
      codexModels.loading ||
      !codexModels.loaded
    )
      return;

    setAiTextModel((current) =>
      pickCodexModel({ currentModel: current, models: codexModels.models }),
    );
    setAiAnalyzeModel((current) =>
      pickCodexModel({ currentModel: current, models: codexModels.models }),
    );
    setAiVisionModel((current) =>
      pickCodexModel({ currentModel: current, models: codexModels.models }),
    );
    const defaultModel = codexModels.defaultModel;
    setAiTextEffort((current) =>
      pickCodexEffort({
        currentEffort: current,
        modelId: aiTextModel === "auto" ? defaultModel : aiTextModel,
        models: codexModels.models,
      }),
    );
    setAiAnalyzeEffort((current) =>
      pickCodexEffort({
        currentEffort: current,
        modelId: aiAnalyzeModel === "auto" ? defaultModel : aiAnalyzeModel,
        models: codexModels.models,
      }),
    );
    setAiVisionEffort((current) =>
      pickCodexEffort({
        currentEffort: current,
        modelId: aiVisionModel === "auto" ? defaultModel : aiVisionModel,
        models: codexModels.models,
      }),
    );
  }, [
    aiProvider,
    codexStatus.connected,
    codexModels.loading,
    codexModels.loaded,
    codexModels.models,
    codexModels.defaultModel,
    aiTextModel,
    aiAnalyzeModel,
    aiVisionModel,
  ]);

  useEffect(() => {
    let cancelled = false;

    const loadConfig = async () => {
      for (let attempt = 0; attempt < 5 && !cancelled; attempt += 1) {
        try {
          const res = await fetch(getApiUrl("/api/config"));
          const data = await res.json();
          if (!cancelled) setCloudConfig(data);
          const lmStudioConfig = data.lmStudioConfig;

          if (lmStudioConfig == null && attempt < 4) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }

          if (lmStudioConfig?.available) {
            setLmStudioAvailable(true);
            setLmStudioModels({
              textModels: lmStudioConfig.textModels || [],
              visionModels: lmStudioConfig.visionModels || [],
            });
            setAiBaseUrl((current) => {
              if ((current || "").trim()) return current;
              return lmStudioConfig.baseUrl || current;
            });
          } else {
            setLmStudioAvailable(false);
            setLmStudioModels({ textModels: [], visionModels: [] });
          }
          return;
        } catch (err) {
          console.error("Error fetching config:", err);
          if (!cancelled)
            setCloudConfig({
              nextcloud: true,
              discoveryError:
                "No se pudo cargar la configuración. Recarga la página para volver a intentar.",
            });
          if (!cancelled) {
            setLmStudioAvailable(false);
            setLmStudioModels({ textModels: [], visionModels: [] });
          }
          return;
        }
      }

      if (!cancelled) {
        setLmStudioAvailable(false);
        setLmStudioModels({ textModels: [], visionModels: [] });
      }
    };

    loadConfig();

    return () => {
      cancelled = true;
    };
  }, []);

  const detectLmStudio = useCallback(async () => {
    if (!aiBaseUrl) return;
    try {
      const res = await fetch(getApiUrl("/api/ai/lmstudio/discover"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: aiBaseUrl, apiKey: apiKey }),
      });
      const data = await res.json();

      if (data.available) {
        setLmStudioAvailable(true);
        setLmStudioModels({
          textModels: data.textModels || [],
          visionModels: data.visionModels || [],
        });
        setAiBaseUrl((current) => {
          if ((current || "").trim()) return current;
          return data.baseUrl || current;
        });
      } else {
        setLmStudioAvailable(false);
        setLmStudioModels({ textModels: [], visionModels: [] });
      }
    } catch (e) {
      console.error("Failed to discover LM Studio", e);
      setLmStudioAvailable(false);
      setLmStudioModels({ textModels: [], visionModels: [] });
      setAiProvider((current) =>
        pickProviderAfterDiscoveryFailure({
          currentProvider: current,
        }),
      );
    }
  }, [aiBaseUrl, apiKey]);

  const refreshOllamaModels = useCallback(async () => {
    const requestId = ++ollamaDiscoveryRequest.current;
    setOllamaDiscovery({
      available: false,
      models: [],
      visionModels: [],
      loading: true,
      error: "",
    });
    try {
      const response = await fetch(getApiUrl("/api/ai/ollama/discover"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: ollamaBaseUrl }),
      });
      const data = await response.json();
      if (!response.ok || !data.available) {
        throw new Error(data.error || data.detail || "Unable to reach Ollama.");
      }
      if (requestId === ollamaDiscoveryRequest.current) {
        setOllamaDiscovery({
          available: true,
          models: data.models || [],
          visionModels: data.visionModels || [],
          loading: false,
          error: "",
        });
      }
    } catch (error) {
      if (requestId === ollamaDiscoveryRequest.current) {
        setOllamaDiscovery({
          available: false,
          models: [],
          visionModels: [],
          loading: false,
          error: error.message,
        });
      }
    }
  }, [ollamaBaseUrl]);

  useEffect(() => {
    const timer = setTimeout(refreshOllamaModels, 500);
    return () => clearTimeout(timer);
  }, [refreshOllamaModels]);

  useEffect(() => {
    if (!ollamaDiscovery.available || ollamaDiscovery.loading) return;
    const availableModels = ollamaDiscovery.visionModels || [];
    if (availableModels.some((model) => model.id === ollamaModel)) return;
    setOllamaModel(availableModels[0]?.id || "");
  }, [
    ollamaDiscovery.available,
    ollamaDiscovery.loading,
    ollamaDiscovery.visionModels,
    ollamaModel,
  ]);

  useEffect(() => {
    if (aiProvider === "lmstudio" && lmStudioAvailable === false) {
      setAiProvider(
        pickProviderAfterDiscoveryFailure({
          currentProvider: "lmstudio",
        }),
      );
    }
  }, [aiProvider, aiBaseUrl, lmStudioAvailable]);

  useEffect(() => {
    if (aiProvider === "lmstudio") {
      const timer = setTimeout(() => {
        detectLmStudio();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [aiProvider, aiBaseUrl, detectLmStudio]);

  const needsOpenRouterKey = !apiKey;
  const needsAiConnection =
    (requiresAiApiKey() && !apiKey) ||
    (aiProvider === "openai-codex" && !codexStatus.connected);
  const lastProviderRef = useRef(aiProvider);

  // Sync state for original video playback
  const [syncedTime, setSyncedTime] = useState(0);
  const [isSyncedPlaying, setIsSyncedPlaying] = useState(false);
  const [syncTrigger, setSyncTrigger] = useState(0);

  const navigateToTab = useCallback((tab) => {
    const nextPath = getPathForTab(tab);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", `${nextPath}${window.location.hash}`);
    }
    setRoute(parseRoute());
  }, []);

  const navigateToProject = useCallback((projectId) => {
    window.history.pushState(
      {},
      "",
      `${buildProjectPath(projectId)}${window.location.hash}`,
    );
    setRoute(parseRoute());
  }, []);

  const openInHyperFrames = useCallback(async (media) => {
    const target = getHyperFramesImport(media, window.location.origin);
    if (!target) {
      window.alert("This video has no file to open in HyperFrames.");
      return;
    }
    try {
      const sourceUrl = target.source.startsWith("blob:")
        ? target.source
        : getApiUrl(target.source);
      await sendToStudio(sourceUrl, target.filename);
    } catch (error) {
      console.error("Unable to open video in HyperFrames", error);
      window.alert(
        error.message || "Unable to open this video in HyperFrames.",
      );
    }
  }, []);

  const navigateToFullVideoEditor = useCallback(
    (projectId, sourceProject) => {
      if (desktop && sourceProject) {
        void openInHyperFrames({
          ...sourceProject,
          video_url:
            sourceProject.source_video_url ||
            sourceProject.video_url ||
            sourceProject.url,
        });
        return;
      }
      const url = new URL(window.location.href);
      const previousUrl = `${url.pathname}${url.search}${url.hash}`;
      url.pathname = buildProjectPath(projectId);
      url.searchParams.set("fullVideoEditor", "1");
      window.history.pushState(
        { ...window.history.state, fullVideoEditorPreviousUrl: previousUrl },
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
      setRoute(parseRoute());
    },
    [openInHyperFrames],
  );

  const closeFullVideoEditor = useCallback((projectId) => {
    if (window.history.state?.fullVideoEditorPreviousUrl) {
      window.history.back();
      return;
    }

    const url = new URL(window.location.href);
    url.pathname = buildProjectPath(projectId);
    url.searchParams.delete("fullVideoEditor");
    window.history.replaceState(
      {},
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    setRoute(parseRoute());
  }, []);

  const navigateToEditor = useCallback(
    (projectId, clipIndex, versionId = null, clip = null) => {
      const hyperFramesClip = typeof projectId === "object" ? projectId : clip;
      if (desktop && hyperFramesClip) {
        void openInHyperFrames(hyperFramesClip);
        return;
      }
      window.history.pushState(
        {},
        "",
        `${buildEditorPath(projectId, clipIndex, versionId)}${window.location.hash}`,
      );
      setRoute(parseRoute());
    },
    [openInHyperFrames],
  );

  useEffect(() => {
    const handlePopState = () => setRoute(parseRoute());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const handleClipPlay = (startTime) => {
    setSyncedTime(startTime);
    setIsSyncedPlaying(true);
    setSyncTrigger((prev) => prev + 1);
  };

  const handleClipPause = () => {
    setIsSyncedPlaying(false);
  };

  const shouldSendAiBaseUrl = useCallback(() => {
    if (aiProvider === "openrouter") return true;
    if (aiProvider !== "lmstudio") return false;
    return !!aiBaseUrl && !!aiBaseUrl.trim();
  }, [aiProvider, aiBaseUrl]);

  // Session Recovery: Restore on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      if (!saved) return;
      const session = JSON.parse(saved);
      if (Date.now() - session.timestamp > SESSION_MAX_AGE) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }
      if (session.jobId && session.status && session.status !== "idle") {
        setJobId(session.jobId);
        setResults(session.results || null);
        setClipRenderJobs(session.clipRenderJobs || {});
        if (session.processingMedia)
          setProcessingMedia(session.processingMedia);
        // If was processing, resume polling; if complete/error, just show results
        setStatus(
          session.status === "processing" ? "processing" : session.status,
        );
        setSessionRecovered(true);
        setTimeout(() => setSessionRecovered(false), 5000);
      }
    } catch {
      localStorage.removeItem(SESSION_KEY);
    }
  }, []);

  // Session Recovery: Save state changes
  useEffect(() => {
    if (status === "idle") {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    try {
      const sessionData = {
        jobId,
        status,
        results,
        clipRenderJobs,
        processingMedia: ["url", "object-storage"].includes(
          processingMedia?.type,
        )
          ? processingMedia
          : null,
        activeTab,
        timestamp: Date.now(),
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(sessionData));
    } catch {
      // localStorage full or serialization error - ignore
    }
  }, [jobId, status, results, clipRenderJobs, activeTab, processingMedia]);

  useEffect(() => {
    // Encrypt Gemini Key too for consistency if desired, but user asked specifically about Social integration not saving well.
    // For now keeping gemini plain for compatibility unless requested.
    if (apiKey) {
      localStorage.setItem("gemini_key", apiKey);
      localStorage.setItem("ai_api_key_v1", apiKey);
    }
  }, [apiKey]);

  useEffect(() => {
    localStorage.setItem("ai_provider_v1", aiProvider);
  }, [aiProvider]);

  useEffect(() => {
    localStorage.setItem("ai_base_url_v1", aiBaseUrl);
  }, [aiBaseUrl]);

  useEffect(() => {
    localStorage.setItem("local_ollama_base_url_v1", ollamaBaseUrl);
  }, [ollamaBaseUrl]);

  useEffect(() => {
    localStorage.setItem("local_ollama_vision_model_v1", ollamaModel);
  }, [ollamaModel]);

  useEffect(() => {
    localStorage.setItem("ai_quality_preset_v1", aiQualityPreset);
  }, [aiQualityPreset]);

  useEffect(() => {
    localStorage.setItem("ai_text_model_v1", aiTextModel);
  }, [aiTextModel]);

  useEffect(() => {
    localStorage.setItem("ai_analyze_model_v1", aiAnalyzeModel);
  }, [aiAnalyzeModel]);

  useEffect(() => {
    localStorage.setItem("ai_vision_model_v1", aiVisionModel);
  }, [aiVisionModel]);

  useEffect(() => {
    localStorage.setItem("ai_image_model_v1", aiImageModel);
  }, [aiImageModel]);

  useEffect(() => {
    localStorage.setItem("ai_text_effort_v1", aiTextEffort);
  }, [aiTextEffort]);

  useEffect(() => {
    localStorage.setItem("ai_analyze_effort_v1", aiAnalyzeEffort);
  }, [aiAnalyzeEffort]);

  useEffect(() => {
    localStorage.setItem("ai_vision_effort_v1", aiVisionEffort);
  }, [aiVisionEffort]);

  useEffect(() => {
    localStorage.setItem("ai_transcription_model_v1", transcriptionModel);
  }, [transcriptionModel]);

  useEffect(() => {
    localStorage.setItem(
      "ai_transcription_openrouter_provider_v1",
      transcriptionOpenRouterProvider,
    );
  }, [transcriptionOpenRouterProvider]);

  useEffect(() => {
    const previousProvider = lastProviderRef.current;
    lastProviderRef.current = aiProvider;

    if (aiProvider === "openai-codex") {
      if (previousProvider !== "openai-codex") {
        setAiTextModel(CODEX_DEFAULT_MODEL);
        setAiAnalyzeModel(CODEX_DEFAULT_MODEL);
        setAiVisionModel(CODEX_DEFAULT_MODEL);
        setAiTextEffort(CODEX_DEFAULT_EFFORT);
        setAiAnalyzeEffort(CODEX_DEFAULT_EFFORT);
        setAiVisionEffort(CODEX_DEFAULT_EFFORT);
      }
      setAiImageModel("");
      return;
    }

    if (aiProvider === "gemini") {
      setAiTextModel((current) =>
        !current || current === "" ? GEMINI_TEXT_MODEL : current,
      );
      setAiAnalyzeModel((current) =>
        !current || current === "" ? GEMINI_TEXT_MODEL : current,
      );
      setAiVisionModel((current) =>
        !current || current === "" ? GEMINI_VISION_MODEL : current,
      );
      setAiImageModel((current) =>
        !current || current === "" ? GEMINI_VISION_MODEL : current,
      );
      return;
    }

    if (aiProvider === "openrouter") {
      setAiBaseUrl(OPENROUTER_BASE_URL);
      setAiTextModel((current) => current || OPENROUTER_DEFAULT_MODEL);
      setAiAnalyzeModel((current) => current || OPENROUTER_DEFAULT_MODEL);
      setAiVisionModel((current) => current || OPENROUTER_DEFAULT_MODEL);
      setAiImageModel("");
      return;
    }

    if (previousProvider === "gemini") {
      setAiTextModel("");
      setAiAnalyzeModel("");
      setAiVisionModel("");
      setAiImageModel("");
    }
  }, [aiProvider]);

  useEffect(() => {
    if (aiProvider === "lmstudio") {
      const nextTextModel = pickLmStudioModel({
        currentModel: aiTextModel,
        models: lmStudioModels.textModels,
      });
      if (nextTextModel && nextTextModel !== aiTextModel) {
        setAiTextModel(nextTextModel);
      }

      const nextAnalyzeModel = pickLmStudioModel({
        currentModel: aiAnalyzeModel,
        models: lmStudioModels.textModels,
      });
      if (nextAnalyzeModel && nextAnalyzeModel !== aiAnalyzeModel) {
        setAiAnalyzeModel(nextAnalyzeModel);
      }

      const nextVisionModel = pickLmStudioModel({
        currentModel: aiVisionModel,
        models: lmStudioModels.visionModels,
      });
      if (
        nextVisionModel !== aiVisionModel &&
        (nextVisionModel || aiVisionModel)
      ) {
        setAiVisionModel(nextVisionModel);
      }
    }
  }, [aiProvider, aiTextModel, aiAnalyzeModel, aiVisionModel, lmStudioModels]);

  useEffect(() => {
    if (aiQualityPreset === "custom") return;
    const preset = QUALITY_PRESETS[aiProvider]?.[aiQualityPreset];
    if (!preset) return;
    setAiTextModel(preset.text);
    setAiAnalyzeModel(preset.analyze);
    setAiVisionModel(preset.vision);
    setAiImageModel(preset.image);
  }, [aiProvider, aiQualityPreset]);

  useEffect(() => {
    localStorage.setItem("clip_count_v1", String(clipCount));
  }, [clipCount]);

  useEffect(() => {
    if (uploadPostKey) {
      localStorage.setItem("uploadPostKey_v3", encrypt(uploadPostKey));
    }
    if (uploadUserId) {
      localStorage.setItem("uploadUserId", uploadUserId);
    }
  }, [uploadPostKey, uploadUserId]);

  useEffect(() => {
    if (elevenLabsKey) {
      localStorage.setItem("elevenLabsKey_v1", encrypt(elevenLabsKey));
    }
  }, [elevenLabsKey]);

  useEffect(() => {
    localStorage.removeItem("falKey_v1");
  }, []);

  const getAiHeaders = (
    contentType = null,
    { requiresRemoteTranscription = false } = {},
  ) => {
    const headers = {
      "X-AI-Provider": aiProvider,
      "X-AI-Model": aiTextModel,
      "X-AI-Analyze-Model": aiAnalyzeModel,
      "X-AI-Vision-Model": aiVisionModel,
      "X-AI-Image-Model": aiImageModel,
      "X-AI-Reasoning-Effort": aiTextEffort,
      "X-AI-Analyze-Reasoning-Effort": aiAnalyzeEffort,
      "X-AI-Vision-Reasoning-Effort": aiVisionEffort,
      "X-AI-Transcription-Model": transcriptionModel,
      "X-AI-Transcription-Language": transcriptionLanguage,
    };
    const configuredTranscriptionProvider =
      transcriptionOpenRouterProvider.trim();
    if (configuredTranscriptionProvider) {
      headers["X-AI-Transcription-OpenRouter-Provider"] =
        configuredTranscriptionProvider;
    }

    if (shouldSendAiBaseUrl()) {
      headers["X-AI-Base-Url"] = resolveAiBaseUrl(aiProvider, aiBaseUrl);
    }

    if (aiProvider === "gemini" && apiKey) {
      headers["X-Gemini-Key"] = apiKey;
    } else if (
      apiKey &&
      shouldForwardApiKey(aiProvider, { requiresRemoteTranscription })
    ) {
      headers["X-AI-Api-Key"] = apiKey;
    }

    if (contentType === "json") {
      headers["Content-Type"] = "application/json";
    }

    return headers;
  };

  const fetchUserProfiles = useCallback(async () => {
    if (!uploadPostKey) return;
    try {
      const res = await fetch(getApiUrl("/api/social/user"), {
        headers: { "X-Upload-Post-Key": uploadPostKey },
      });
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      if (data.profiles && data.profiles.length > 0) {
        setUserProfiles(data.profiles);
        // Auto select first if none selected
        if (!uploadUserId) {
          setUploadUserId(data.profiles[0].username);
        }
      } else {
        alert("No profiles found for this API Key.");
      }
    } catch (e) {
      alert("Error fetching User Profiles. Please check key.");
      console.error(e);
    }
  }, [uploadPostKey, uploadUserId]);

  useEffect(() => {
    if (uploadPostKey && userProfiles.length === 0) {
      fetchUserProfiles();
    }
  }, [uploadPostKey, userProfiles.length, fetchUserProfiles]);

  useEffect(() => {
    let interval;
    if (status === "processing" && jobId) {
      interval = setInterval(async () => {
        try {
          const data = await pollJob(jobId);
          console.log("Job status:", data);

          // Update results if available (real-time)
          if (data.result) {
            setResults(data.result);
          }

          if (data.status === "clips_ready") {
            setStatus("clips-ready");
            const activeRenders = activeClipRenderJobs(data.clip_renders);
            setClipRenderJobs(activeRenders);
            if (Object.keys(activeRenders).length === 0)
              clearInterval(interval);
          } else if (data.status === "completed") {
            setStatus("complete");
            clearInterval(interval);
          } else if (data.status === "failed") {
            setStatus("error");
            const errorMsg =
              data.error ||
              (data.logs && data.logs.length > 0
                ? data.logs[data.logs.length - 1]
                : "Process failed");
            setLogs((prev) => [...prev, "Error: " + errorMsg]);
            clearInterval(interval);
          } else {
            // Update logs if available
            if (data.logs) setLogs(data.logs);
          }
        } catch (e) {
          console.error("Polling error", e);
        }
      }, 2000);
    }
    return () => clearInterval(interval);
  }, [status, jobId]);

  useEffect(() => {
    const entries = Object.entries(clipRenderJobs);
    if (entries.length === 0) return undefined;
    let cancelled = false;
    const pollClipRenders = async () => {
      const completed = [];
      await Promise.all(
        entries.map(async ([clipIndex, renderJobId]) => {
          try {
            const data = await pollJob(renderJobId);
            if (data.status === "completed" || data.status === "failed") {
              completed.push({ clipIndex: Number(clipIndex), data });
            }
          } catch (error) {
            console.error("Clip render polling error", error);
          }
        }),
      );
      if (cancelled || completed.length === 0) return;
      const parent = await pollJob(jobId);
      if (cancelled) return;
      if (parent.result) setResults(parent.result);
      setClipRenderJobs((current) => {
        const next = { ...current };
        completed.forEach(({ clipIndex, data }) => {
          if (data.status === "failed") {
            setResults((currentResult) => {
              if (!currentResult?.clips?.[clipIndex]) return currentResult;
              const clips = [...currentResult.clips];
              clips[clipIndex] = {
                ...clips[clipIndex],
                render_status: "failed",
                render_error: data.error || "Clip render failed",
              };
              return { ...currentResult, clips };
            });
          }
          delete next[clipIndex];
        });
        return next;
      });
    };
    pollClipRenders();
    const timer = setInterval(pollClipRenders, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [clipRenderJobs, jobId]);

  const handleProcess = async (data) => {
    if (!data.discoveryId && requiresAiApiKey() && !apiKey) {
      setShowKeyModal(true);
      return;
    }
    if (
      !data.discoveryId &&
      aiProvider === "openai-codex" &&
      !codexStatus.connected
    ) {
      navigateToTab("settings");
      setLogs([
        codexStatus.requiresReconnect
          ? "Reconnect ChatGPT in Settings before processing."
          : "Connect ChatGPT in Settings before processing.",
      ]);
      setStatus("error");
      return;
    }
    if (!data.discoveryId && aiProvider === "lmstudio" && !aiBaseUrl.trim()) {
      navigateToTab("settings");
      setLogs(["LM Studio mode needs a Base URL. Set it in Settings first."]);
      setStatus("error");
      return;
    }
    if (data.clipAnalysisBackend === "ollama") {
      const modelInstalled = ollamaDiscovery.visionModels.some(
        (model) => model.id === ollamaModel,
      );
      if (!ollamaDiscovery.available || !modelInstalled) {
        navigateToTab("settings");
        setLogs([
          "The selected Ollama vision model is unavailable. Check its setup in Settings.",
        ]);
        setStatus("error");
        return;
      }
    }
    setStatus("processing");
    setLogs(["Starting process..."]);
    setResults(null);
    setClipRenderJobs({});
    setProcessingMedia(data);

    try {
      const { headers, body } = buildProcessRequest({
        data,
        headers: getAiHeaders(null, { requiresRemoteTranscription: true }),
      });
      const selectedClipCount = data.clipCount || clipCount;
      const processUrl = getApiUrl(
        `/api/process?clip_count=${encodeURIComponent(selectedClipCount)}`,
      );

      const res = await fetch(processUrl, {
        method: "POST",
        headers,
        body,
      });

      if (!res.ok) throw new Error(await res.text());
      const resData = await res.json();
      setJobId(resData.job_id);
    } catch (e) {
      setStatus("error");
      setLogs((l) => [...l, `Error starting job: ${e.message}`]);
    }
  };

  const handleReset = () => {
    setStatus("idle");
    setJobId(null);
    setResults(null);
    setClipRenderJobs({});
    setLogs([]);
    setProcessingMedia(null);
    localStorage.removeItem(SESSION_KEY);
  };

  const handleRenderClip = async (clipIndex) => {
    if (!jobId) return;
    try {
      const response = await fetch(
        getApiUrl(`/api/jobs/${jobId}/clips/${clipIndex}/render`),
        {
          method: "POST",
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.detail || "Could not queue clip render");
      setClipRenderJobs((current) => ({
        ...current,
        [clipIndex]: data.job_id,
      }));
      setResults((current) => {
        if (!current?.clips?.[clipIndex]) return current;
        const clips = [...current.clips];
        clips[clipIndex] = {
          ...clips[clipIndex],
          render_status: "queued",
          render_job_id: data.job_id,
        };
        return { ...current, clips };
      });
    } catch (error) {
      setResults((current) => {
        if (!current?.clips?.[clipIndex]) return current;
        const clips = [...current.clips];
        clips[clipIndex] = {
          ...clips[clipIndex],
          render_status: "failed",
          render_error: error.message,
        };
        return { ...current, clips };
      });
    }
  };

  const handleSaveClipRange = async (clipIndex, range) => {
    if (!jobId) return false;
    try {
      const response = await fetch(
        getApiUrl(`/api/jobs/${jobId}/clips/${clipIndex}/source-range`),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(range),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.detail || "Could not save clip range");
      setResults((current) => {
        if (!current?.clips?.[clipIndex]) return current;
        const clips = [...current.clips];
        clips[clipIndex] = {
          ...clips[clipIndex],
          start: data.start,
          end: data.end,
        };
        return { ...current, clips };
      });
      return { start: data.start, end: data.end };
    } catch {
      return false;
    }
  };

  // --- UI Components ---

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("openshorts_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });

  const handleSidebarOpenChange = (open) => {
    const collapsed = !open;
    setSidebarCollapsed(collapsed);
    try {
      localStorage.setItem("openshorts_sidebar_collapsed", String(collapsed));
    } catch (error) {
      console.warn("Unable to persist sidebar preference", error);
    }
  };

  const NavItem = ({ tabKey, icon: Icon, label }) => {
    const { isMobile, state, toggleSidebar } = useSidebar();
    const isCollapsed = state === "collapsed" && !isMobile;
    const isActive = activeTab === tabKey;
    return (
      <SidebarMenuItem>
        <div className="relative group/nav">
          <SidebarMenuButton
            isActive={isActive}
            onClick={() => {
              navigateToTab(tabKey);
              if (isMobile) toggleSidebar();
            }}
            aria-label={label}
            title={isCollapsed ? label : undefined}
            className="text-sidebar-foreground/70"
          >
            <Icon className="size-4 shrink-0" />
            <span className={isCollapsed ? "sr-only" : "truncate"}>
              {label}
            </span>
          </SidebarMenuButton>
        </div>
      </SidebarMenuItem>
    );
  };

  const AppSidebar = () => {
    const { isMobile, state } = useSidebar();
    const isCollapsed = state === "collapsed" && !isMobile;

    return (
      <Sidebar collapsible="icon">
        <SidebarHeader
          className={`transition-all duration-300 ${
            isCollapsed
              ? "px-0 py-0"
              : "flex-row items-center justify-between px-4 py-5"
          }`}
        >
          {!isCollapsed && (
            <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-sm font-semibold tracking-tight text-sidebar-foreground">
              OpenShorts
            </span>
          )}
          {isMobile && (
            <SidebarTrigger title="Close navigation">
              <X size={16} />
            </SidebarTrigger>
          )}
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup className="px-3 py-4">
            <SidebarGroupLabel className={isCollapsed ? "hidden" : "px-2"}>
              Workspace
            </SidebarGroupLabel>
            <SidebarMenu>
              <NavItem
                tabKey="dashboard"
                icon={LayoutDashboard}
                label="Clip Generator"
              />
              {!desktop && (
                <NavItem tabKey="editor" icon={Scissors} label="Local Editor" />
              )}
              {desktop && (
                <NavItem
                  tabKey="hyperframes"
                  icon={Clapperboard}
                  label="HyperFrames"
                />
              )}
              <NavItem tabKey="ai-agent" icon={Bot} label="AI Agent" />
              <NavItem tabKey="projects" icon={FolderOpen} label="Projects" />
              <NavItem
                tabKey="performance"
                icon={Activity}
                label="Performance"
              />
              {desktop && (
                <NavItem tabKey="services" icon={Cpu} label="Services" />
              )}
              <NavItem tabKey="settings" icon={Settings} label="Settings" />
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>

        {!isMobile && (
          <SidebarFooter
            className={
              isCollapsed ? "items-center px-0 py-2" : "items-end px-1 py-2"
            }
          >
            <SidebarTrigger
              className="shrink-0"
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <PanelLeft className="size-4 shrink-0" />
            </SidebarTrigger>
          </SidebarFooter>
        )}
      </Sidebar>
    );
  };

  const workspace = (
    <SidebarProvider
      open={!sidebarCollapsed}
      onOpenChange={handleSidebarOpenChange}
      className="bg-background selection:bg-primary/30"
    >
      <AppSidebar />

      {route.editor && (
        <div
          data-testid="editor-route-loading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0d0d0f] text-white"
          aria-hidden="true"
        >
          <div className="flex flex-col items-center gap-3 text-zinc-300">
            <Loader2
              className="h-8 w-8 animate-spin text-cyan-300"
              aria-hidden="true"
            />
            <span className="text-sm">Loading editor...</span>
          </div>
        </div>
      )}

      <SidebarInset className="flex h-full flex-1 flex-col overflow-hidden relative">
        {["editor", "hyperframes"].includes(activeTab) && (
          <SidebarTrigger className="fixed left-3 top-3 z-50 border border-sidebar-border bg-sidebar/90 text-sidebar-foreground md:hidden">
            <Menu size={16} />
          </SidebarTrigger>
        )}
        {/* Background Gradients */}
        <div className="absolute inset-0 overflow-hidden -z-10 pointer-events-none">
          <div className="absolute -top-[10%] -right-[10%] w-[50%] h-[50%] bg-primary/5 rounded-full blur-[120px]" />
        </div>

        {/* Top Header */}
        {!["editor", "hyperframes"].includes(activeTab) && (
          <header className="h-16 border-b border-white/5 bg-background/50 backdrop-blur-md flex items-center justify-between px-6 shrink-0 z-10">
            <div className="flex items-center gap-4">
              <SidebarTrigger
                className="md:hidden"
                aria-label="Open navigation"
              >
                <Menu size={16} />
              </SidebarTrigger>
              {status !== "idle" && (
                <Button
                  variant="ghost"
                  onClick={handleReset}
                  className="flex items-center gap-2 text-sm text-zinc-400 hover:text-white transition-colors"
                >
                  <PlusCircle size={16} />
                  <span className="hidden sm:inline">New Project</span>
                </Button>
              )}
            </div>

            <div className="flex items-center gap-4">
              {userProfiles.length > 0 && (
                <UserProfileSelector
                  profiles={userProfiles}
                  selectedUserId={uploadUserId}
                  onSelect={setUploadUserId}
                />
              )}

              {needsAiConnection &&
                activeTab !== "services" &&
                !(
                  cloudConfig?.nextcloud &&
                  activeTab === "dashboard" &&
                  status === "idle"
                ) && (
                  <Button
                    variant="ghost"
                    onClick={() => navigateToTab("settings")}
                    className="text-xs text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1 rounded-full border border-amber-500/30 transition-colors flex items-center gap-1.5"
                    title="Click to configure your API keys"
                  >
                    <AlertTriangle size={12} />
                    {aiProvider === "openai-codex" && !needsOpenRouterKey
                      ? "Connect ChatGPT"
                      : `${needsOpenRouterKey ? "OpenRouter" : "Gemini"} API Key Missing`}
                  </Button>
                )}
            </div>
          </header>
        )}

        {/* Persistent Missing Keys Banner — visible on every screen */}
        {needsAiConnection &&
          activeTab !== "hyperframes" &&
          activeTab !== "settings" &&
          activeTab !== "services" &&
          !(cloudConfig?.nextcloud && activeTab === "dashboard") && (
            <div className="mx-6 mt-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between gap-4 shrink-0 animate-[fadeIn_0.3s_ease-out]">
              <div className="flex items-center gap-3 text-sm text-amber-200">
                <KeyRound size={16} className="shrink-0 text-amber-400" />
                <div>
                  <span className="font-semibold">
                    {aiProvider === "openai-codex" && !needsOpenRouterKey
                      ? "ChatGPT connection required."
                      : `${needsOpenRouterKey ? "OpenRouter" : "Gemini"} API key missing.`}
                  </span>{" "}
                  <span className="text-amber-200/80">
                    {aiProvider === "openai-codex" && !needsOpenRouterKey
                      ? "Connect your ChatGPT account in Settings to use OpenAI Codex. Upload-Post is optional and only needed for social publishing."
                      : `Set your ${needsOpenRouterKey ? "OpenRouter" : "Gemini"} API key to use OpenShorts. Upload-Post is optional and only needed if you want social publishing.`}
                  </span>
                </div>
              </div>
              <Button
                variant="ghost"
                onClick={() => navigateToTab("settings")}
                className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black transition-colors"
              >
                Go to Settings
              </Button>
            </div>
          )}

        {/* Session Recovery Banner */}
        {sessionRecovered && (
          <div className="mx-6 mt-2 p-3 bg-primary/10 border border-primary/20 rounded-xl flex items-center justify-between animate-[fadeIn_0.3s_ease-out] shrink-0">
            <div className="flex items-center gap-2 text-sm text-primary">
              <RotateCcw size={16} />
              <span className="font-medium">Session recovered</span>
              <span className="text-zinc-400 text-xs">
                Your previous work has been restored.
              </span>
            </div>
            <Button
              variant="ghost"
              onClick={() => setSessionRecovered(false)}
              className="text-zinc-500 hover:text-white transition-colors"
            >
              <X size={14} />
            </Button>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 overflow-hidden relative">
          {desktop && activeTab === "hyperframes" && (
            <React.Suspense
              fallback={<div className="p-6">Loading Studio…</div>}
            >
              <HyperFramesStudio />
            </React.Suspense>
          )}
          {desktop && activeTab === "services" && (
            <DesktopServices onOllamaChange={refreshOllamaModels} />
          )}
          {activeTab === "performance" && (
            <React.Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Loading performance metrics…
                </div>
              }
            >
              <PerformanceDashboard />
            </React.Suspense>
          )}

          {/* View: Settings */}
          {activeTab === "settings" && (
            <div className="h-full overflow-y-auto custom-scrollbar p-5 md:p-8">
              <div className="mx-auto max-w-5xl space-y-4 pb-8 animate-[fadeIn_0.3s_ease-out]">
                <header className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Settings size={20} />
                    </div>
                    <div>
                      <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                        Settings
                      </h1>
                      <p className="mt-1 text-sm text-muted-foreground">
                        API keys are stored locally and sent only with requests
                        that need them.
                      </p>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className="h-auto gap-2 px-3 py-1.5 text-muted-foreground"
                  >
                    <Shield size={14} className="text-emerald-500" />
                    Local key storage
                  </Badge>
                </header>

                <Tabs defaultValue="ai" className="space-y-4">
                  <TabsList className="grid h-auto w-full grid-cols-2 sm:inline-grid sm:grid-cols-4">
                    <TabsTrigger value="ai" className="px-3 py-2">
                      AI & models
                    </TabsTrigger>
                    <TabsTrigger value="audio" className="px-3 py-2">
                      Audio
                    </TabsTrigger>
                    <TabsTrigger value="publishing" className="px-3 py-2">
                      Publishing
                    </TabsTrigger>
                    <TabsTrigger value="translation" className="px-3 py-2">
                      Translation
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="ai" className="mt-0">
                    <AISettingsPanel
                      aiProvider={aiProvider}
                      setAiProvider={setAiProvider}
                      apiKey={apiKey}
                      setApiKey={setApiKey}
                      aiBaseUrl={aiBaseUrl}
                      setAiBaseUrl={setAiBaseUrl}
                      aiQualityPreset={aiQualityPreset}
                      setAiQualityPreset={setAiQualityPreset}
                      aiTextModel={aiTextModel}
                      setAiTextModel={setAiTextModel}
                      aiAnalyzeModel={aiAnalyzeModel}
                      setAiAnalyzeModel={setAiAnalyzeModel}
                      aiVisionModel={aiVisionModel}
                      setAiVisionModel={setAiVisionModel}
                      aiImageModel={aiImageModel}
                      setAiImageModel={setAiImageModel}
                      aiTextEffort={aiTextEffort}
                      setAiTextEffort={setAiTextEffort}
                      aiAnalyzeEffort={aiAnalyzeEffort}
                      setAiAnalyzeEffort={setAiAnalyzeEffort}
                      aiVisionEffort={aiVisionEffort}
                      setAiVisionEffort={setAiVisionEffort}
                      lmStudioAvailable={lmStudioAvailable}
                      lmStudioModels={lmStudioModels}
                      codexStatus={codexStatus}
                      codexPending={codexPending}
                      codexError={codexError}
                      codexModels={codexModels}
                      codexModelsLoading={codexModels.loading}
                      codexModelsError={codexModels.error}
                      onConnectCodex={connectCodex}
                      onDisconnectCodex={disconnectCodex}
                      onRefreshCodexModels={refreshCodexModels}
                      onDetectLmStudio={detectLmStudio}
                      ollamaBaseUrl={ollamaBaseUrl}
                      setOllamaBaseUrl={updateOllamaBaseUrl}
                      ollamaModel={ollamaModel}
                      setOllamaModel={setOllamaModel}
                      ollamaDiscovery={ollamaDiscovery}
                      onRefreshOllamaModels={refreshOllamaModels}
                    />
                  </TabsContent>

                  <TabsContent value="audio" className="mt-0">
                    <AudioSettingsPanel
                      apiKey={apiKey}
                      transcriptionModel={transcriptionModel}
                      setTranscriptionModel={setTranscriptionModel}
                      transcriptionLanguage={transcriptionLanguage}
                      setTranscriptionLanguage={
                        handleTranscriptionLanguageChange
                      }
                      transcriptionOpenRouterProvider={
                        transcriptionOpenRouterProvider
                      }
                      setTranscriptionOpenRouterProvider={
                        setTranscriptionOpenRouterProvider
                      }
                    />
                  </TabsContent>

                  <TabsContent value="publishing" className="mt-0">
                    <Card
                      className={
                        !uploadPostKey ? "border-amber-500/40" : undefined
                      }
                    >
                      <CardHeader>
                        <div className="flex items-start justify-between gap-4">
                          <div className="space-y-1.5">
                            <CardTitle>Social integration</CardTitle>
                            <CardDescription>
                              Connect Upload-Post to publish clips to TikTok,
                              Instagram Reels, and YouTube Shorts.
                            </CardDescription>
                          </div>
                          <Badge variant="outline">Optional</Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                          Clip generation works without this integration.
                        </p>
                        <div className="space-y-4">
                          <Label className="block space-y-2 text-sm font-medium text-foreground">
                            Upload-Post API key
                            <Input
                              type="password"
                              value={uploadPostKey}
                              onChange={(e) => setUploadPostKey(e.target.value)}
                              placeholder="ey..."
                              autoComplete="off"
                            />
                          </Label>
                          <div className="flex flex-wrap items-center gap-3">
                            <Button
                              variant="default"
                              onClick={fetchUserProfiles}
                            >
                              Connect
                            </Button>
                            <span className="text-sm text-muted-foreground">
                              Keys are stored locally and sent only when
                              publishing.
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                            <Button
                              asChild
                              variant="link"
                              size="sm"
                              className="h-auto p-0"
                            >
                              <a
                                href="https://app.upload-post.com/login"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                1. Sign in
                              </a>
                            </Button>
                            <Button
                              asChild
                              variant="link"
                              size="sm"
                              className="h-auto p-0"
                            >
                              <a
                                href="https://app.upload-post.com/manage-users"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                2. Connect profiles
                              </a>
                            </Button>
                            <Button
                              asChild
                              variant="link"
                              size="sm"
                              className="h-auto p-0"
                            >
                              <a
                                href="https://app.upload-post.com/api-keys"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                3. Create an API key
                              </a>
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="translation" className="mt-0">
                    <Card>
                      <CardHeader>
                        <div className="flex items-start justify-between gap-4">
                          <div className="space-y-1.5">
                            <CardTitle>Video translation</CardTitle>
                            <CardDescription>
                              Configure ElevenLabs dubbing for translated clips.
                            </CardDescription>
                          </div>
                          <Badge variant="outline">Optional</Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                          Speech is translated while preserving the original
                          voice characteristics.
                        </p>
                        <div className="space-y-4">
                          <Label className="block space-y-2 text-sm font-medium text-foreground">
                            ElevenLabs API key
                            <Input
                              type="password"
                              value={elevenLabsKey}
                              onChange={(e) => setElevenLabsKey(e.target.value)}
                              placeholder="sk_..."
                              autoComplete="off"
                            />
                          </Label>
                          <div className="flex flex-wrap items-center gap-3">
                            <Button
                              variant="default"
                              onClick={() => {
                                if (elevenLabsKey) {
                                  localStorage.setItem(
                                    "elevenLabsKey_v1",
                                    encrypt(elevenLabsKey),
                                  );
                                  alert("ElevenLabs API Key saved!");
                                }
                              }}
                            >
                              Save
                            </Button>
                            <span className="text-sm text-muted-foreground">
                              The key stays in this browser and is sent only for
                              processing.
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                            <Button
                              asChild
                              variant="link"
                              size="sm"
                              className="h-auto p-0"
                            >
                              <a
                                href="https://elevenlabs.io/sign-up"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Create an account
                              </a>
                            </Button>
                            <Button
                              asChild
                              variant="link"
                              size="sm"
                              className="h-auto p-0"
                            >
                              <a
                                href="https://elevenlabs.io/app/settings/api-keys"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Manage API keys
                              </a>
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          )}

          {!desktop && activeTab === "editor" && (
            <React.Suspense
              fallback={<div className="p-6">Loading editor…</div>}
            >
              <LocalEditorTab />
            </React.Suspense>
          )}

          {/* View: AI Agent */}
          {activeTab === "ai-agent" && <AIAgentPage />}

          {activeTab === "projects" && (
            <React.Suspense
              fallback={<div className="p-6">Loading projects…</div>}
            >
              <ProjectLibrary
                aiProvider={aiProvider}
                aiApiKey={apiKey}
                getAiHeaders={getAiHeaders}
                clipAnalysisBackend={clipAnalysisBackend}
                onClipAnalysisBackendChange={setClipAnalysisBackend}
                configuredProviderLabel={
                  {
                    gemini: "Gemini",
                    openrouter: "OpenRouter",
                    lmstudio: "LM Studio",
                    "openai-codex": "OpenAI Codex (ChatGPT)",
                  }[aiProvider] || aiProvider
                }
                defaultTranscriptionLanguage={transcriptionLanguage}
                ollamaBaseUrl={ollamaBaseUrl}
                ollamaModel={ollamaModel}
                ollamaAvailable={ollamaDiscovery.visionModels.some(
                  (model) => model.id === ollamaModel,
                )}
                onOpenSettings={() => navigateToTab("settings")}
                projectId={route.projectId}
                editorClipIndex={route.clipIndex}
                editorOpen={route.editor}
                fullVideoEditorOpen={route.fullVideoEditor}
                nativeEditor={desktop}
                versionId={route.versionId}
                onOpenProject={navigateToProject}
                onBackToProjects={() => navigateToTab("projects")}
                onOpenEditor={navigateToEditor}
                onOpenFullVideoEditor={navigateToFullVideoEditor}
                onCloseFullVideoEditor={() =>
                  closeFullVideoEditor(route.projectId)
                }
                onCloseEditor={() => navigateToProject(route.projectId)}
                onVersionChange={(versionId) =>
                  navigateToEditor(route.projectId, route.clipIndex, versionId)
                }
              />
            </React.Suspense>
          )}

          {/* View: Gallery */}
          {/* {activeTab === 'gallery' && (
            <Gallery />
          )} */}

          {/* View: Dashboard (Idle) */}
          {activeTab === "dashboard" && status === "idle" && (
            <div
              data-testid="dashboard-scroll-container"
              className="h-full overflow-y-auto custom-scrollbar animate-[fadeIn_0.3s_ease-out]"
            >
              {cloudConfig === null ? (
                <div className="p-8">Loading workspace…</div>
              ) : cloudConfig?.nextcloud ? (
                <Discovery
                  error={cloudConfig.discoveryError}
                  getHeaders={getAiHeaders}
                  onProcess={handleProcess}
                  onSettings={() => navigateToTab("settings")}
                  model={ollamaModel}
                  origin={ollamaBaseUrl}
                  codexConnected={codexStatus.connected}
                  codexModels={codexModels}
                  ollamaModels={ollamaDiscovery.visionModels}
                  ollamaTextModels={ollamaDiscovery.models}
                  studioTextModels={lmStudioModels.textModels}
                  settingsTextModel={aiAnalyzeModel}
                  transcriptionModel={transcriptionModel}
                  transcriptionLanguage={transcriptionLanguage}
                  transcriptionRoute={transcriptionOpenRouterProvider}
                  studioModels={lmStudioModels.visionModels}
                  studioUrl={aiProvider === "lmstudio" ? aiBaseUrl : ""}
                  settingsProvider={aiProvider}
                  settingsModel={aiVisionModel}
                />
              ) : (
                <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col gap-7 px-5 py-8 md:px-8 md:py-10 xl:px-10">
                  <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
                    <div className="max-w-3xl space-y-3">
                      <Badge
                        variant="outline"
                        className="gap-1.5 rounded-md border-primary/25 bg-primary/10 px-2 py-1 font-medium text-primary"
                      >
                        <Sparkles className="size-3.5" />
                        AI clip workspace
                      </Badge>
                      <div className="space-y-2">
                        <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl">
                          Turn long videos into share-ready shorts.
                        </h1>
                        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground md:text-base">
                          Choose a source and your preferred format. OpenShorts
                          will find the moments worth sharing.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="mr-1">Ready for</span>
                      <Badge
                        variant="secondary"
                        className="gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 font-medium text-muted-foreground"
                      >
                        <Youtube className="size-3.5 text-red-400" /> YouTube
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 font-medium text-muted-foreground"
                      >
                        <Instagram className="size-3.5 text-pink-400" /> Reels
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 font-medium text-muted-foreground"
                      >
                        <TikTokIcon /> TikTok
                      </Badge>
                    </div>
                  </div>

                  <MediaInput
                    onProcess={handleProcess}
                    isProcessing={status === "processing"}
                    targetClipCount={clipCount}
                    onTargetClipCountChange={setClipCount}
                    defaultTranscriptionLanguage={transcriptionLanguage}
                    clipAnalysisBackend={clipAnalysisBackend}
                    onClipAnalysisBackendChange={setClipAnalysisBackend}
                    configuredProviderLabel={
                      {
                        gemini: "Gemini",
                        openrouter: "OpenRouter",
                        lmstudio: "LM Studio",
                        "openai-codex": "OpenAI Codex (ChatGPT)",
                      }[aiProvider] || aiProvider
                    }
                    ollamaBaseUrl={ollamaBaseUrl}
                    ollamaModel={ollamaModel}
                    ollamaAvailable={ollamaDiscovery.visionModels.some(
                      (model) => model.id === ollamaModel,
                    )}
                    onOpenSettings={() => navigateToTab("settings")}
                  />
                </div>
              )}
            </div>
          )}

          {/* View: Processing / Results (Split View) */}
          {activeTab === "dashboard" &&
            (status === "processing" ||
              status === "clips-ready" ||
              status === "complete" ||
              status === "error") && (
              <div className="h-full flex flex-col md:flex-row animate-[fadeIn_0.3s_ease-out]">
                {/* Left Panel: Preview & Status */}
                <div
                  className={`${status === "complete" || status === "clips-ready" ? "w-full md:w-[30%] lg:w-[25%]" : "w-full md:w-[55%] lg:w-[60%]"} h-full flex flex-col border-r border-white/5 bg-black/20 p-6 overflow-y-auto custom-scrollbar transition-all duration-700 ease-in-out`}
                >
                  <div className="mb-6 flex items-center justify-between">
                    <h2 className="text-lg font-semibold flex items-center gap-2">
                      <Activity
                        className={`text-primary ${status === "processing" ? "animate-pulse" : ""}`}
                        size={20}
                      />
                      Live Analysis
                    </h2>
                    <span
                      className={`text-xs px-2 py-1 rounded-full border ${
                        status === "processing"
                          ? "bg-primary/10 border-primary/20 text-primary"
                          : status === "complete" || status === "clips-ready"
                            ? "bg-green-500/10 border-green-500/20 text-green-400"
                            : "bg-red-500/10 border-red-500/20 text-red-400"
                      }`}
                    >
                      {status.toUpperCase()}
                    </span>
                  </div>

                  {/* Video Preview */}
                  {processingMedia && (
                    <ProcessingAnimation
                      media={processingMedia}
                      isComplete={
                        status === "complete" || status === "clips-ready"
                      }
                      syncedTime={syncedTime}
                      isSyncedPlaying={isSyncedPlaying}
                      syncTrigger={syncTrigger}
                      aiProvider={aiProvider}
                      aiTextModel={aiTextModel}
                    />
                  )}

                  {/* Logs Terminal */}
                  <div
                    className={`bg-[#0c0c0e] rounded-xl border border-white/10 overflow-hidden flex flex-col transition-all duration-500 ${status === "complete" || status === "clips-ready" ? "h-32 min-h-0 opacity-50 hover:opacity-100" : "flex-1 min-h-[200px]"}`}
                  >
                    <div className="px-4 py-2 border-b border-white/5 flex items-center justify-between bg-white/5 shrink-0">
                      <span className="text-xs font-mono text-zinc-400 flex items-center gap-2">
                        <Terminal size={12} /> System Logs
                      </span>
                      <Button
                        variant="ghost"
                        onClick={() => setLogsVisible(!logsVisible)}
                        className="text-zinc-500 hover:text-white transition-colors"
                      >
                        {logsVisible ? (
                          <ChevronDown size={14} />
                        ) : (
                          <ChevronDown size={14} className="rotate-180" />
                        )}
                      </Button>
                    </div>
                    {logsVisible && (
                      <div className="flex-1 p-4 overflow-y-auto font-mono text-xs space-y-1.5 custom-scrollbar text-zinc-400">
                        {logs.map((log, i) => (
                          <div
                            key={i}
                            className={`flex gap-2 ${log.toLowerCase().includes("error") ? "text-red-400" : "text-zinc-400"}`}
                          >
                            <span className="text-zinc-700 shrink-0">
                              {new Date().toLocaleTimeString()}
                            </span>
                            <span>{log}</span>
                          </div>
                        ))}
                        {status === "processing" && (
                          <div className="animate-pulse text-primary/70">_</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Panel: Results Grid */}
                <div
                  className={`${status === "complete" || status === "clips-ready" ? "w-full md:w-[70%] lg:w-[75%]" : "w-full md:w-[45%] lg:w-[40%]"} h-full flex flex-col bg-background p-6 transition-all duration-700 ease-in-out`}
                >
                  <h2 className="text-lg font-semibold mb-6 flex items-center gap-2 shrink-0">
                    <Sparkles className="text-yellow-400" size={20} />
                    Generated Shorts
                    {results?.clips?.length > 0 && (
                      <span className="text-xs bg-white/10 text-white px-2 py-0.5 rounded-full ml-auto">
                        {results.clips.length} Clips
                      </span>
                    )}
                    {results?.cost_analysis && (
                      <span
                        className="text-xs bg-green-500/10 border border-green-500/20 text-green-400 px-2 py-0.5 rounded-full ml-2"
                        title={`Input: ${results.cost_analysis.input_tokens} | Output: ${results.cost_analysis.output_tokens}`}
                      >
                        $
                        {Number.isFinite(results.cost_analysis.total_cost)
                          ? results.cost_analysis.total_cost.toFixed(5)
                          : "N/A"}
                      </span>
                    )}
                    {results?.clips?.length > 1 && status === "complete" && (
                      <Button
                        variant="ghost"
                        onClick={() => setShowScheduleWeek(true)}
                        className="ml-auto flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-purple-500/20 to-indigo-500/20 hover:from-purple-500/30 hover:to-indigo-500/30 border border-purple-500/30 text-purple-300 hover:text-purple-200 rounded-full text-xs font-bold transition-all"
                      >
                        <Calendar size={14} />
                        Programar Semana
                      </Button>
                    )}
                  </h2>

                  <div className="flex-1 overflow-y-auto custom-scrollbar p-1">
                    {results && results.clips && results.clips.length > 0 ? (
                      <div
                        className={`grid gap-4 pb-10 ${status === "complete" || status === "clips-ready" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"}`}
                      >
                        <React.Suspense
                          fallback={<div className="p-6">Loading clips…</div>}
                        >
                          {results.clips.map((clip, i) => (
                            <ResultCard
                              key={i}
                              clip={clip}
                              layout="compact"
                              index={i}
                              jobId={jobId}
                              uploadPostKey={uploadPostKey}
                              uploadUserId={uploadUserId}
                              aiProvider={aiProvider}
                              aiApiKey={apiKey}
                              getAiHeaders={getAiHeaders}
                              onEditorOpen={
                                desktop ? navigateToEditor : undefined
                              }
                              timelineEditorLabel={
                                desktop
                                  ? "Edit in HyperFrames"
                                  : "Edit Timeline"
                              }
                              elevenLabsKey={elevenLabsKey}
                              onPlay={(time) => handleClipPlay(time)}
                              onPause={handleClipPause}
                              onRenderClip={
                                status === "clips-ready"
                                  ? handleRenderClip
                                  : undefined
                              }
                              onSaveClipRange={
                                status === "clips-ready" ||
                                status === "complete"
                                  ? handleSaveClipRange
                                  : undefined
                              }
                              renderStatus={clip.render_status}
                              renderError={clip.render_error}
                              masterDuration={
                                results.source_duration_seconds ||
                                clip.master_duration ||
                                clip.source_duration_seconds
                              }
                            />
                          ))}
                        </React.Suspense>
                      </div>
                    ) : status === "processing" ? (
                      <div className="h-full flex flex-col items-center justify-center text-zinc-500 space-y-4 opacity-50">
                        <div className="w-12 h-12 rounded-full border-2 border-zinc-800 border-t-primary animate-spin" />
                        <p className="text-sm">Waiting for clips...</p>
                      </div>
                    ) : status === "error" ? (
                      <div className="h-full flex flex-col items-center justify-center text-red-400 space-y-2">
                        <p>Generation failed.</p>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            )}
        </div>
      </SidebarInset>

      {/* Missing API Key Modal */}
      {showKeyModal && (
        <Dialog
          open={showKeyModal}
          onOpenChange={(open) => !open && setShowKeyModal(false)}
        >
          <DialogContent
            showClose={false}
            closeOnEscape={false}
            overlayClassName="bg-black/60 backdrop-blur-sm"
            className="block w-[calc(100%-2rem)] max-w-md space-y-4 rounded-2xl border-white/10 bg-[#18181b] p-6"
          >
            <DialogTitle className="text-lg font-bold text-white">
              {!apiKey
                ? "Gemini API Key Required"
                : "Optional Publishing Setup"}
            </DialogTitle>
            <DialogDescription className="text-sm text-zinc-400">
              OpenShorts needs a{" "}
              <strong className="text-zinc-200">Gemini</strong> API key for
              generation. <strong className="text-zinc-200">Upload-Post</strong>{" "}
              is optional and only used for social publishing.
            </DialogDescription>

            {/* Gemini block */}
            <div
              className={`rounded-lg p-4 space-y-2 border ${!apiKey ? "bg-blue-500/5 border-blue-500/30" : "bg-white/5 border-white/10 opacity-70"}`}
            >
              <p className="text-xs font-semibold text-zinc-200 flex items-center gap-2">
                {apiKey ? (
                  <Check size={12} className="text-green-400" />
                ) : (
                  <AlertTriangle size={12} className="text-amber-400" />
                )}
                Gemini API Key{" "}
                {apiKey && <span className="text-green-400">— set</span>}
              </p>
              {!apiKey && (
                <>
                  <ol className="text-xs text-zinc-400 space-y-1 list-decimal list-inside">
                    <li>
                      Go to{" "}
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 underline"
                      >
                        aistudio.google.com/app/apikey
                      </a>
                    </li>
                    <li>Sign in with your Google account</li>
                    <li>Click "Create API Key"</li>
                    <li>Copy the key and paste it below</li>
                  </ol>
                  <Input
                    type="text"
                    placeholder="Paste your Gemini API key here..."
                    className="w-full bg-black/50 border border-white/20 rounded-lg px-4 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-blue-500"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target.value.trim()) {
                        setApiKey(e.target.value.trim());
                      }
                    }}
                  />
                </>
              )}
            </div>

            {/* Upload-Post block */}
            <div
              className={`rounded-lg p-4 space-y-2 border ${!uploadPostKey ? "bg-violet-500/5 border-violet-500/30" : "bg-white/5 border-white/10 opacity-70"}`}
            >
              <p className="text-xs font-semibold text-zinc-200 flex items-center gap-2">
                {uploadPostKey ? (
                  <Check size={12} className="text-green-400" />
                ) : (
                  <AlertTriangle size={12} className="text-amber-400" />
                )}
                Upload-Post API Key{" "}
                {uploadPostKey && <span className="text-green-400">— set</span>}
              </p>
              {!uploadPostKey && (
                <>
                  <p className="text-xs text-zinc-400">
                    Optional. Add this only if you want to publish your clips to
                    TikTok, Instagram Reels, and YouTube Shorts. Free tier
                    available, no credit card needed.
                  </p>
                  <ol className="text-xs text-zinc-400 space-y-1 list-decimal list-inside">
                    <li>
                      Register at{" "}
                      <a
                        href="https://app.upload-post.com/login"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-violet-400 underline"
                      >
                        app.upload-post.com
                      </a>
                    </li>
                    <li>Connect your TikTok, Instagram, or YouTube accounts</li>
                    <li>
                      Go to{" "}
                      <a
                        href="https://app.upload-post.com/api-keys"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-violet-400 underline"
                      >
                        API Keys
                      </a>{" "}
                      and generate one
                    </li>
                    <li>Paste it below</li>
                  </ol>
                  <Input
                    type="text"
                    placeholder="Paste your Upload-Post API key here..."
                    className="w-full bg-black/50 border border-white/20 rounded-lg px-4 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-violet-500"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target.value.trim()) {
                        setUploadPostKey(e.target.value.trim());
                      }
                    }}
                  />
                </>
              )}
            </div>

            <div className="flex gap-3">
              <Button
                variant="ghost"
                onClick={() => setShowKeyModal(false)}
                className="flex-1 text-sm text-zinc-400 py-2 rounded-lg border border-white/10 hover:bg-white/5 transition-colors"
              >
                Close
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setShowKeyModal(false);
                  navigateToTab("settings");
                }}
                className="flex-1 text-sm text-white py-2 rounded-lg bg-blue-600 hover:bg-blue-500 transition-colors font-medium"
              >
                Open Settings
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      <ScheduleWeekModal
        isOpen={showScheduleWeek}
        onClose={() => setShowScheduleWeek(false)}
        clips={results?.clips || []}
        jobId={jobId}
        uploadPostKey={uploadPostKey}
        uploadUserId={uploadUserId}
      />
    </SidebarProvider>
  );
  return (
    <TranslationModels.Provider
      value={{
        aiProvider,
        aiTextModel,
        aiTextEffort,
        ollamaDiscovery,
        ollamaBaseUrl,
        codexModels,
        lmStudioModels,
      }}
    >
      {workspace}
    </TranslationModels.Provider>
  );
}

export default App;
