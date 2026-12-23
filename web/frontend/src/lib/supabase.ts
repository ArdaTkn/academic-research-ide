import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface WebRuntimeConfig {
  apiBaseUrl?: string;
  authMode?: "supabase" | "dev";
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

declare global {
  interface Window {
    __WEB_RUNTIME_CONFIG__?: WebRuntimeConfig;
  }
}

function getRuntimeConfig(): WebRuntimeConfig {
  if (typeof window === "undefined") return {};
  return window.__WEB_RUNTIME_CONFIG__ ?? {};
}

const runtimeCfg = getRuntimeConfig();
const supabaseUrl = (runtimeCfg.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || "").trim();
const supabaseAnonKey = (
  runtimeCfg.supabaseAnonKey ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  ""
).trim();
const explicitAuthMode = (
  runtimeCfg.authMode ||
  import.meta.env.VITE_AUTH_MODE ||
  ""
)
  .trim()
  .toLowerCase();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export function isDevAuthMode(): boolean {
  if (explicitAuthMode === "supabase") return false;
  if (explicitAuthMode === "dev") return true;
  return !isSupabaseConfigured;
}

export const supabase: SupabaseClient | null =
  isSupabaseConfigured && !isDevAuthMode()
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

export async function getAccessToken(): Promise<string | null> {
  if (!supabase || isDevAuthMode()) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function getCurrentUserEmail(): Promise<string | null> {
  if (!supabase || isDevAuthMode()) return "dev@local.test";
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.email ?? null;
}

export async function signOutUser(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}
