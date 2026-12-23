export const PUBLISHING_TOKENS_STORAGE_KEY = "academic_research_ide_web.publishing_tokens";

export interface PublishingTokensConfig {
  zenodoToken: string;
  zenodoSandbox: boolean;
  osfToken: string;
  orcidToken: string;
}

export const DEFAULT_PUBLISHING_TOKENS: PublishingTokensConfig = {
  zenodoToken: "",
  zenodoSandbox: true,
  osfToken: "",
  orcidToken: "",
};

export function loadPublishingTokens(): PublishingTokensConfig {
  if (typeof window === "undefined") return { ...DEFAULT_PUBLISHING_TOKENS };
  try {
    const raw = window.localStorage?.getItem(PUBLISHING_TOKENS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PUBLISHING_TOKENS };
    const parsed = JSON.parse(raw) as Partial<PublishingTokensConfig>;
    return {
      zenodoToken: typeof parsed.zenodoToken === "string" ? parsed.zenodoToken.trim() : "",
      zenodoSandbox: typeof parsed.zenodoSandbox === "boolean" ? parsed.zenodoSandbox : true,
      osfToken: typeof parsed.osfToken === "string" ? parsed.osfToken.trim() : "",
      orcidToken: typeof parsed.orcidToken === "string" ? parsed.orcidToken.trim() : "",
    };
  } catch {
    return { ...DEFAULT_PUBLISHING_TOKENS };
  }
}

export function savePublishingTokens(
  patch: Partial<PublishingTokensConfig>,
): PublishingTokensConfig {
  const current = loadPublishingTokens();
  const next: PublishingTokensConfig = {
    zenodoToken:
      patch.zenodoToken !== undefined ? patch.zenodoToken.trim() : current.zenodoToken,
    zenodoSandbox:
      patch.zenodoSandbox !== undefined ? patch.zenodoSandbox : current.zenodoSandbox,
    osfToken: patch.osfToken !== undefined ? patch.osfToken.trim() : current.osfToken,
    orcidToken: patch.orcidToken !== undefined ? patch.orcidToken.trim() : current.orcidToken,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem(PUBLISHING_TOKENS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore private mode / storage quota restrictions
    }
  }
  return next;
}

export function clearPublishingToken(
  key: "zenodoToken" | "osfToken" | "orcidToken",
): PublishingTokensConfig {
  return savePublishingTokens({ [key]: "" });
}
