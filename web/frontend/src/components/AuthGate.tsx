import type { Session } from "@supabase/supabase-js";
import { BookOpenCheck, Loader2, Lock, Mail, Sparkles } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "@/i18n";
import { isDevAuthMode, supabase } from "@/lib/supabase";

interface AuthGateProps {
  children: ReactNode;
}

export function AuthGate({ children }: AuthGateProps) {
  const { t, locale, setLocale } = useI18n();
  const devMode = isDevAuthMode() || !supabase;

  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!devMode);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (devMode || !supabase) {
      setLoading(false);
      return;
    }
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (mounted) {
        setSession(data.session ?? null);
        setLoading(false);
      }
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        setSession(nextSession);
        setLoading(false);
      }
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [devMode]);

  if (devMode) {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-slate-50 text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (session) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || password.length < 8) {
      setErrorMsg(t("auth.validationError"));
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) setErrorMsg(error.message);
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setErrorMsg(error.message);
        } else if (!data.session) {
          setInfoMsg(t("auth.checkEmailConfirm"));
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSignIn = async () => {
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: "demo@academic-ide.app",
        password: "ResearchDemo2026!",
      });
      if (error) {
        setErrorMsg(error.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-screen flex-col items-center justify-center bg-slate-50 p-6 text-slate-900">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <BookOpenCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-academic text-lg font-semibold text-slate-900">{t("app.title")}</h1>
              <p className="text-xs text-slate-500">{t("auth.subtitle")}</p>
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

        <div className="mt-6 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("signin");
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "signin" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t("auth.signInTab")}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "signup" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t("auth.signUpTab")}
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">{t("auth.email")}</label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="researcher@university.edu"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">{t("auth.password")}</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {infoMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{mode === "signin" ? t("auth.signInAction") : t("auth.signUpAction")}</span>
          </button>
        </form>

        <div className="my-4 flex items-center gap-2 text-[11px] text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>{t("auth.or")}</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDemoSignIn()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 disabled:opacity-60"
        >
          <Sparkles className="h-3.5 w-3.5 text-amber-700" />
          <span>{t("auth.tryDemo")}</span>
        </button>

        <p className="mt-2 rounded-lg border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5 text-center text-[11px] leading-snug text-amber-900">
          {t("auth.demoWarning")}
        </p>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-slate-500">
          {t("auth.byokNote")}
        </p>
      </div>
    </div>
  );
}
