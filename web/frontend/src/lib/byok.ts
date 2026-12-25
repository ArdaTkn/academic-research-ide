import type { AiMode, CloudProviderId } from "@/types/contracts";

export interface CloudProviderMeta {
  id: CloudProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
}

export const CLOUD_PROVIDERS: Record<CloudProviderId, CloudProviderMeta> = {
  gemini: {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
  },
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
  },
};

export const BYOK_STORAGE_KEY = "academic_research_ide_web.byok";
export const BYOK_SESSION_KEY = "academic_research_ide_web.byok.session_key";
export const BYOK_CHANGED_EVENT = "academic-ide:byok-changed";

export interface ByokConfig {
  aiMode: AiMode;
  provider: CloudProviderId;
  model: string;
  apiKey: string;
  embeddingProvider: "local_hash" | "openai_compatible";
  sessionOnlyKey?: boolean;
}

export const DEFAULT_BYOK_CONFIG: ByokConfig = {
  aiMode: "ai",
  provider: "gemini",
  model: CLOUD_PROVIDERS.gemini.defaultModel,
  apiKey: "",
  embeddingProvider: "local_hash",
  sessionOnlyKey: false,
};

export function normalizeCloudProvider(raw: string | null | undefined): CloudProviderId {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (cleaned === "openai" || cleaned === "gemini" || cleaned === "groq" || cleaned === "openrouter") {
    return cleaned;
  }
  return "gemini";
}

export function loadByokConfig(): ByokConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_BYOK_CONFIG };
  }
  try {
    const raw = window.localStorage?.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BYOK_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ByokConfig>;
    const provider = normalizeCloudProvider(parsed.provider);
    const sessionOnlyKey = parsed.sessionOnlyKey === true;
    const storedApiKey = sessionOnlyKey
      ? (window.sessionStorage?.getItem(BYOK_SESSION_KEY) ?? "").trim()
      : typeof parsed.apiKey === "string"
        ? parsed.apiKey.trim()
        : "";
    return {
      aiMode: parsed.aiMode === "library_only" ? "library_only" : "ai",
      provider,
      model:
        typeof parsed.model === "string" && parsed.model.trim()
          ? parsed.model.trim()
          : CLOUD_PROVIDERS[provider].defaultModel,
      apiKey: storedApiKey,
      embeddingProvider:
        parsed.embeddingProvider === "openai_compatible" ? "openai_compatible" : "local_hash",
      sessionOnlyKey,
    };
  } catch {
    return { ...DEFAULT_BYOK_CONFIG };
  }
}

export function saveByokConfig(patch: Partial<ByokConfig>): ByokConfig {
  const current = loadByokConfig();
  const nextProvider =
    patch.provider !== undefined ? normalizeCloudProvider(patch.provider) : current.provider;
  const next: ByokConfig = {
    aiMode: patch.aiMode ?? current.aiMode,
    provider: nextProvider,
    model:
      patch.model !== undefined && patch.model.trim()
        ? patch.model.trim()
        : patch.provider !== undefined && patch.provider !== current.provider
          ? CLOUD_PROVIDERS[nextProvider].defaultModel
          : current.model,
    apiKey: patch.apiKey !== undefined ? patch.apiKey.trim() : current.apiKey,
    embeddingProvider: patch.embeddingProvider ?? current.embeddingProvider,
    sessionOnlyKey: patch.sessionOnlyKey ?? current.sessionOnlyKey ?? false,
  };
  if (typeof window !== "undefined") {
    try {
      if (next.sessionOnlyKey) {
        if (next.apiKey) {
          window.sessionStorage?.setItem(BYOK_SESSION_KEY, next.apiKey);
        } else {
          window.sessionStorage?.removeItem(BYOK_SESSION_KEY);
        }
        window.localStorage?.setItem(BYOK_STORAGE_KEY, JSON.stringify({ ...next, apiKey: "" }));
      } else {
        window.sessionStorage?.removeItem(BYOK_SESSION_KEY);
        window.localStorage?.setItem(BYOK_STORAGE_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota / private mode failures
    }
    try {
      window.dispatchEvent(new Event(BYOK_CHANGED_EVENT));
    } catch {
      // Ignore environments without Event constructor
    }
  }
  return next;
}

export function clearByokApiKey(): ByokConfig {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem(BYOK_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return saveByokConfig({ apiKey: "" });
}

export function getByokHeaders(): Record<string, string> {
  const cfg = loadByokConfig();
  const headers: Record<string, string> = {
    "X-AI-Mode": cfg.aiMode,
    "X-LLM-Provider": cfg.provider,
    "X-LLM-Model": cfg.model,
    "X-Embedding-Provider": cfg.embeddingProvider,
  };
  if (cfg.apiKey) {
    headers["X-LLM-Api-Key"] = cfg.apiKey;
  }
  return headers;
}
