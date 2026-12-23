import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { APP_VERSION } from "@/version";

interface StartupReadinessGateProps {
  children: ReactNode;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export function StartupReadinessGate({
  children,
  pollIntervalMs = 800,
  timeoutMs = 75_000,
}: StartupReadinessGateProps) {
  const { t, locale, setLocale } = useI18n();
  const [phase, setPhase] = useState<"checking" | "ready" | "error">("checking");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const startedAtRef = useRef<number>(Date.now());

  const runReadinessLoop = useCallback(() => {
    startedAtRef.current = Date.now();
    setPhase("checking");
    setErrorMessage(null);
    setAttempt((a) => a + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const probeOnce = async () => {
      if (cancelled) return;
      try {
        const health = await apiClient.getHealth();
        if (cancelled) return;
        if (health.status === "ok" && health.db_ok && health.vector_ok) {
          setPhase("ready");
          return;
        }
      } catch (err) {
        if (cancelled) return;
        const elapsed = Date.now() - startedAtRef.current;
        if (elapsed >= timeoutMs) {
          setErrorMessage(err instanceof Error && err.message ? err.message : null);
          setPhase("error");
          return;
        }
      }

      const elapsed = Date.now() - startedAtRef.current;
      if (elapsed >= timeoutMs) {
        setPhase("error");
        return;
      }

      timer = setTimeout(() => {
        void probeOnce();
      }, pollIntervalMs);
    };

    void probeOnce();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [attempt, pollIntervalMs, timeoutMs]);

  if (phase === "ready") {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen w-screen flex-col items-center justify-center bg-slate-50 p-6 text-slate-900">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <BookOpenCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-academic text-lg font-semibold text-slate-900">{t("startup.title")}</h1>
                <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">{t("startup.webSubtitle")}</p>
            </div>
          </div>

          <div
            className="inline-flex shrink-0 items-center rounded-xl border border-slate-200 bg-slate-100 p-1 text-[11px] font-semibold"
            role="group"
            aria-label={t("settings.uiLanguage")}
          >
            {(["en", "tr"] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLocale(code)}
                className={`rounded-lg px-2 py-0.5 uppercase transition ${
                  locale === code ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {code}
              </button>
            ))}
          </div>
        </div>

        {phase === "checking" ? (
          <div className="mt-6 space-y-3">
            <div className="flex items-center gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2.5 text-xs font-medium text-indigo-900">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
              <span>{t("startup.webWaiting")}</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">{t("startup.webColdStartHint")}</p>
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>{t("startup.stage.health")}</span>
            </div>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{t("startup.errorTitle")}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-rose-800">
                {errorMessage ?? t("startup.webErrorTimeout")}
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={runReadinessLoop}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white shadow-2xs hover:bg-indigo-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t("startup.retry")}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
