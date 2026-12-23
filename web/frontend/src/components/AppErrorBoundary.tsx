import { AlertTriangle, Check, Copy, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { translate } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  copied: boolean;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: "",
    errorStack: "",
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error.message || String(error),
      errorStack: error.stack || "",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Workspace ErrorBoundary caught unhandled error:", error, info.componentStack);
    if (info.componentStack && !this.state.errorStack) {
      this.setState({ errorStack: info.componentStack });
    }
  }

  handleReload = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  handleCopyDetail = async () => {
    const detail = [this.state.errorMessage, this.state.errorStack].filter(Boolean).join("\n\n");
    try {
      await navigator.clipboard?.writeText(detail);
      this.setState({ copied: true });
      setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Clipboard may be unavailable in restricted webviews.
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const locale = useWorkspaceStore.getState().locale;
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f3ece0] px-6 py-10 text-[#2b241b]">
        <div className="w-full max-w-lg rounded-2xl border border-[#dfd3bc] bg-[#faf6ee] p-7 shadow-xl">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-[#935711]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-[#2b241b]">
                {t("errorBoundary.title")}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[#6b5d4d]">
                {t("errorBoundary.subtitle")}
              </p>
            </div>
          </div>

          {this.state.errorMessage && (
            <pre className="mt-5 max-h-36 overflow-auto rounded-lg border border-[#dfd3bc] bg-[#f3ece0] p-3 font-mono text-xs text-[#4f4335]">
              {this.state.errorMessage}
            </pre>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={this.handleCopyDetail}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfd3bc] bg-[#f3ece0] px-3.5 py-2 text-xs font-medium text-[#4f4335] hover:bg-[#ebe1d0]"
            >
              {this.state.copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-700" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {this.state.copied ? t("errorBoundary.copied") : t("errorBoundary.copyDetail")}
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7b480d]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("errorBoundary.reload")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
