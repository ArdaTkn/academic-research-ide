import { Keyboard, X } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function ShortcutsModal() {
  const { t } = useI18n();
  const isOpen = useWorkspaceStore((s) => s.isShortcutsModalOpen);
  const setOpen = useWorkspaceStore((s) => s.setShortcutsModalOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, setOpen]);

  if (!isOpen) return null;

  const shortcuts: Array<{ keys: string[]; label: string }> = [
    { keys: ["⌘/Ctrl", "K"], label: t("shortcuts.cmdPalette") },
    { keys: ["⌘/Ctrl", "1"], label: t("shortcuts.tabGraph") },
    { keys: ["⌘/Ctrl", "2"], label: t("shortcuts.tabMatrix") },
    { keys: ["⌘/Ctrl", "3"], label: t("shortcuts.tabDraft") },
    { keys: ["⌘/Ctrl", "4"], label: t("shortcuts.tabOverview") },
    { keys: ["⌘/Ctrl", "Shift", "Z"], label: t("shortcuts.zenMode") },
    { keys: ["@"], label: t("shortcuts.citeAt") },
    { keys: ["?"], label: t("shortcuts.help") },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2b241b]/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
    >
      <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#dfd3bc] bg-[#faf6ee] p-6 text-[#2b241b] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#e5dac6] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#dfd3bc] bg-[#f3ece0] text-[#935711]">
              <Keyboard className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 id="shortcuts-modal-title" className="text-base font-semibold text-[#2b241b]">
                {t("shortcuts.title")}
              </h2>
              <p className="text-xs text-[#6b5d4d]">{t("shortcuts.subtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t("common.close")}
            className="rounded-lg p-1.5 text-[#6b5d4d] hover:bg-[#efe6d6] hover:text-[#2b241b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-4 divide-y divide-[#ede4d4]">
          {shortcuts.map((item) => (
            <li
              key={item.label}
              className="flex items-center justify-between gap-4 py-2.5 text-xs"
            >
              <span className="text-[#4f4335]">{item.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {item.keys.map((kbd) => (
                  <kbd
                    key={kbd}
                    className="rounded-md border border-[#d6c8ae] bg-[#f3ece0] px-2 py-0.5 font-mono text-[11px] font-medium text-[#2b241b]"
                  >
                    {kbd}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex justify-end border-t border-[#e5dac6] pt-3.5">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg bg-[#935711] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7b480d]"
          >
            {t("common.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
