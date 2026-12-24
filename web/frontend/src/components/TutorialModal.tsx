import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  Database,
  FileText,
  GitFork,
  KeyRound,
  Keyboard,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiClient } from "@/api/client";
import { useI18n, type TranslationKey } from "@/i18n";
import { getCurrentUserEmail } from "@/lib/supabase";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export const TUTORIAL_SEEN_PREFIX = "academic_research_ide_web.tutorial_seen.";

export function hasSeenTutorial(userKey: string): boolean {
  if (typeof window === "undefined") return false;
  const safeKey = (userKey || "dev").trim().toLowerCase();
  try {
    return window.localStorage?.getItem(`${TUTORIAL_SEEN_PREFIX}${safeKey}`) === "1";
  } catch {
    return false;
  }
}

export function markTutorialSeen(userKey: string): void {
  if (typeof window === "undefined") return;
  const safeKey = (userKey || "dev").trim().toLowerCase();
  try {
    window.localStorage?.setItem(`${TUTORIAL_SEEN_PREFIX}${safeKey}`, "1");
  } catch {
    // Ignore storage access restrictions
  }
}

interface TutorialStepSpec {
  id: string;
  icon: typeof BookOpenCheck;
  accentBg: string;
  accentText: string;
  titleKey: TranslationKey;
  subtitleKey: TranslationKey;
  bulletKeys: [TranslationKey, TranslationKey, TranslationKey];
}

const STEPS: TutorialStepSpec[] = [
  {
    id: "welcome",
    icon: BookOpenCheck,
    accentBg: "bg-[#935711]/10 border-[#935711]/25",
    accentText: "text-[#935711]",
    titleKey: "tutorial.step1.title",
    subtitleKey: "tutorial.step1.subtitle",
    bulletKeys: ["tutorial.step1.bullet1", "tutorial.step1.bullet2", "tutorial.step1.bullet3"],
  },
  {
    id: "ai",
    icon: KeyRound,
    accentBg: "bg-amber-50 border-amber-200",
    accentText: "text-amber-700",
    titleKey: "tutorial.step2.title",
    subtitleKey: "tutorial.step2.subtitle",
    bulletKeys: ["tutorial.step2.bullet1", "tutorial.step2.bullet2", "tutorial.step2.bullet3"],
  },
  {
    id: "autopilot",
    icon: Sparkles,
    accentBg: "bg-indigo-50 border-indigo-200",
    accentText: "text-indigo-700",
    titleKey: "tutorial.step3.title",
    subtitleKey: "tutorial.step3.subtitle",
    bulletKeys: ["tutorial.step3.bullet1", "tutorial.step3.bullet2", "tutorial.step3.bullet3"],
  },
  {
    id: "workspace",
    icon: GitFork,
    accentBg: "bg-emerald-50 border-emerald-200",
    accentText: "text-emerald-700",
    titleKey: "tutorial.step4.title",
    subtitleKey: "tutorial.step4.subtitle",
    bulletKeys: ["tutorial.step4.bullet1", "tutorial.step4.bullet2", "tutorial.step4.bullet3"],
  },
  {
    id: "publish",
    icon: FileText,
    accentBg: "bg-sky-50 border-sky-200",
    accentText: "text-sky-700",
    titleKey: "tutorial.step5.title",
    subtitleKey: "tutorial.step5.subtitle",
    bulletKeys: ["tutorial.step5.bullet1", "tutorial.step5.bullet2", "tutorial.step5.bullet3"],
  },
  {
    id: "ready",
    icon: Keyboard,
    accentBg: "bg-[#f3ebde] border-[#decab0]",
    accentText: "text-[#7a4b12]",
    titleKey: "tutorial.step6.title",
    subtitleKey: "tutorial.step6.subtitle",
    bulletKeys: ["tutorial.step6.bullet1", "tutorial.step6.bullet2", "tutorial.step6.bullet3"],
  },
];

export function TutorialModal() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const isOpen = useWorkspaceStore((s) => s.isTutorialOpen);
  const setTutorialOpen = useWorkspaceStore((s) => s.setTutorialOpen);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [stepIndex, setStepIndex] = useState(0);
  const [isSeedingDemo, setIsSeedingDemo] = useState(false);
  const userKeyRef = useRef<string>("dev");

  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      void getCurrentUserEmail()
        .then((email) => {
          if (email) userKeyRef.current = email;
        })
        .catch(() => {
          userKeyRef.current = "dev";
        });
    }
  }, [isOpen]);

  const finishTutorial = () => {
    markTutorialSeen(userKeyRef.current);
    setTutorialOpen(false);
    void getCurrentUserEmail()
      .then((email) => markTutorialSeen(email || userKeyRef.current))
      .catch(() => {
        // Already marked synchronously with userKeyRef.current
      });
    void apiClient.patchConfig({ onboarding_completed: true }).catch(() => {
      // Best effort: localStorage flag already prevents re-showing
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finishTutorial();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const step = STEPS[stepIndex] ?? STEPS[0];
  const StepIcon = step.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === STEPS.length - 1;
  const progressPct = Math.round(((stepIndex + 1) / STEPS.length) * 100);

  const handleOpenAiSettings = () => {
    finishTutorial();
    setSettingsOpen(true);
  };

  const handleSeedDemo = async () => {
    setIsSeedingDemo(true);
    try {
      const res = await apiClient.seedDemoWorkspace();
      setActiveProjectId(res.project_id);
      if (res.draft_id) setSelectedDraftId(res.draft_id);
      setActiveTab("overview");
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["papers"] });
      void queryClient.invalidateQueries({ queryKey: ["analytics-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
      pushToast(
        "success",
        t(res.already_existed ? "onboarding.demoAlreadyExists" : "onboarding.demoLoaded", {
          name: res.project_name,
        }),
      );
      finishTutorial();
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : t("common.unexpectedError"));
    } finally {
      setIsSeedingDemo(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#231d16]/50 p-4 backdrop-blur-[2px]"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#dfd4c1] bg-[#fdfbf7] shadow-2xl">
        {/* Sticky Header */}
        <div className="border-b border-[#e8decb] bg-[#f7f2ea] px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${step.accentBg} ${step.accentText}`}
              >
                <StepIcon className="h-5 w-5" />
              </div>
              <div>
                <span className="inline-flex items-center rounded-full border border-[#dccdb6] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#7a4b12]">
                  {t("tutorial.stepCounter", { current: stepIndex + 1, total: STEPS.length })}
                </span>
                <h2
                  id="tutorial-modal-title"
                  className="mt-1 font-academic text-lg font-semibold leading-snug text-[#231d16]"
                >
                  {t(step.titleKey)}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={finishTutorial}
              aria-label={t("tutorial.skip")}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#dfd4c1] bg-white text-[#5f5242] transition hover:bg-[#f1eadf] hover:text-[#231d16]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#e6dccb]">
            <div
              className="h-full rounded-full bg-[#935711] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <p className="text-sm leading-relaxed text-[#4a3f32]">{t(step.subtitleKey)}</p>

          <ul className="space-y-2.5">
            {step.bulletKeys.map((key) => (
              <li
                key={key}
                className="flex items-start gap-3 rounded-xl border border-[#e6dccb] bg-white p-3.5 text-[13px] leading-relaxed text-[#2f271e] shadow-[0_1px_2px_rgba(43,36,27,0.03)]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#935711]" />
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>

          {step.id === "ai" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/75 px-4 py-3">
              <p className="text-xs text-amber-950">{t("nav.aiNotConnectedTooltip")}</p>
              <button
                type="button"
                onClick={handleOpenAiSettings}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#935711] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#7a460c]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t("tutorial.openAiSettings")}</span>
              </button>
            </div>
          )}

          {step.id === "ready" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d8cbb5] bg-[#f4eee3] px-4 py-3">
                <span className="text-xs font-medium text-[#3b3024]">
                  {t("onboarding.demoLoaded", { name: "Demo" }).replace(": Demo", "")}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSeedDemo()}
                  disabled={isSeedingDemo}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#935711] bg-white px-3 py-1.5 text-xs font-semibold text-[#935711] transition hover:bg-[#fdf5e9] disabled:opacity-60"
                >
                  {isSeedingDemo ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Database className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isSeedingDemo ? t("tutorial.loadingDemo") : t("tutorial.loadDemo")}
                  </span>
                </button>
              </div>
              <p className="text-center text-xs text-[#6b5d4d]">{t("tutorial.reopenHint")}</p>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8decb] bg-[#f7f2ea] px-6 py-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={finishTutorial}
              className="text-xs font-medium text-[#6b5d4d] transition hover:text-[#231d16]"
            >
              {t("tutorial.skip")}
            </button>
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Tutorial steps">
              {STEPS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === stepIndex}
                  aria-label={t("tutorial.stepCounter", { current: idx + 1, total: STEPS.length })}
                  onClick={() => setStepIndex(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === stepIndex
                      ? "w-6 bg-[#935711]"
                      : idx < stepIndex
                        ? "w-2 bg-[#c89b66]"
                        : "w-2 bg-[#d7cbb8] hover:bg-[#baa990]"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#d6c9b4] bg-white px-3 py-1.5 text-xs font-medium text-[#3b3024] transition hover:bg-[#f1eadf]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t("tutorial.prev")}</span>
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={finishTutorial}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#7a460c]"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{t("tutorial.finish")}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(STEPS.length - 1, i + 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-[#935711] px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#7a460c]"
              >
                <span>{t("tutorial.next")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
