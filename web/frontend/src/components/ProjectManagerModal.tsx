import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FolderKanban, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Project } from "@/types/contracts";

const PROJECT_COLORS = ["#935711", "#2f6842", "#2a5d7c", "#8b3a2b", "#6d4c7d"];

export function ProjectManagerModal() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const isOpen = useWorkspaceStore((s) => s.isProjectModalOpen);
  const setOpen = useWorkspaceStore((s) => s.setProjectModalOpen);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [managePapersProjectId, setManagePapersProjectId] = useState<string | null>(null);
  const [paperFilter, setPaperFilter] = useState("");

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.getProjects(),
    enabled: isOpen,
  });

  const allPapersQuery = useQuery({
    queryKey: ["papers", "all-for-project-modal"],
    queryFn: () => apiClient.getPapers({ limit: 500 }),
    enabled: isOpen,
  });

  const memberPapersQuery = useQuery({
    queryKey: ["papers", "members-of", managePapersProjectId],
    queryFn: () => apiClient.getPapers({ project_id: managePapersProjectId!, limit: 500 }),
    enabled: isOpen && Boolean(managePapersProjectId),
  });

  const projects = projectsQuery.data ?? [];

  useEffect(() => {
    if (isOpen && !managePapersProjectId && (activeProjectId || projects.length > 0)) {
      setManagePapersProjectId(activeProjectId ?? projects[0]?.id ?? null);
    }
    if (!isOpen) {
      setEditingId(null);
      setConfirmDeleteId(null);
      setName("");
      setDescription("");
      setPaperFilter("");
    }
  }, [activeProjectId, isOpen, managePapersProjectId, projects]);

  const invalidateAllScoped = () => {
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
    void queryClient.invalidateQueries({ queryKey: ["papers"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix-methods"] });
    void queryClient.invalidateQueries({ queryKey: ["graph"] });
    void queryClient.invalidateQueries({ queryKey: ["drafts"] });
    void queryClient.invalidateQueries({ queryKey: ["project-prisma"] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createProject({
        name: name.trim(),
        description: description.trim() || null,
        color,
      }),
    onSuccess: (created) => {
      setName("");
      setDescription("");
      setActiveProjectId(created.id);
      setManagePapersProjectId(created.id);
      invalidateAllScoped();
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.updateProject(id, {
        name: name.trim(),
        description: description.trim() || null,
        color,
      }),
    onSuccess: () => {
      setEditingId(null);
      setName("");
      setDescription("");
      invalidateAllScoped();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteProject(id),
    onSuccess: (_res, deletedId) => {
      setConfirmDeleteId(null);
      if (activeProjectId === deletedId) setActiveProjectId(null);
      if (managePapersProjectId === deletedId) setManagePapersProjectId(null);
      invalidateAllScoped();
    },
  });

  const toggleMemberMutation = useMutation({
    mutationFn: async ({
      projectId,
      paperId,
      isMember,
    }: {
      projectId: string;
      paperId: string;
      isMember: boolean;
    }): Promise<void> => {
      if (isMember) {
        await apiClient.removePaperFromProject(projectId, paperId);
      } else {
        await apiClient.addPaperToProject(projectId, paperId);
      }
    },
    onSuccess: () => {
      invalidateAllScoped();
    },
  });

  const memberPaperIds = useMemo(
    () => new Set((memberPapersQuery.data?.items ?? []).map((p) => p.id)),
    [memberPapersQuery.data?.items],
  );

  const filteredPoolPapers = useMemo(() => {
    const q = paperFilter.trim().toLowerCase();
    const list = allPapersQuery.data?.items ?? [];
    if (!q) return list;
    return list.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.authors.some((a) => a.toLowerCase().includes(q)),
    );
  }, [allPapersQuery.data?.items, paperFilter]);

  if (!isOpen) return null;

  const startEdit = (proj: Project) => {
    setEditingId(proj.id);
    setName(proj.name);
    setDescription(proj.description ?? "");
    setColor(proj.color || PROJECT_COLORS[0]);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("projects.manageTitle")}
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
              <FolderKanban className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-academic text-base font-semibold text-slate-900">
                {t("projects.manageTitle")}
              </h2>
              <p className="text-xs text-slate-500">{t("projects.manageSubtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 md:grid-cols-12 md:divide-x md:divide-y-0">
          {/* Sol sütun: Proje oluşturma & listesi */}
          <div className="flex flex-col overflow-y-auto p-5 md:col-span-6">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="mb-2 text-xs font-semibold text-slate-700">
                {editingId ? t("projects.edit") : t("projects.newTitle")}
              </div>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("projects.namePlaceholder")}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("projects.descPlaceholder")}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {PROJECT_COLORS.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setColor(swatch)}
                      className={`h-5 w-5 rounded-full border-2 transition ${
                        color === swatch ? "scale-110 border-slate-900" : "border-white"
                      }`}
                      style={{ backgroundColor: swatch }}
                      aria-label={swatch}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  {editingId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null);
                        setName("");
                        setDescription("");
                      }}
                      className="rounded-lg px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-200/70"
                    >
                      {t("common.cancel")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!name.trim() || createMutation.isPending || updateMutation.isPending}
                    onClick={() => {
                      if (editingId) {
                        updateMutation.mutate(editingId);
                      } else {
                        createMutation.mutate();
                      }
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{editingId ? t("projects.save") : t("projects.create")}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {projectsQuery.isLoading ? (
                <div className="flex items-center gap-2 py-6 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t("sidebar.loadingPapers")}</span>
                </div>
              ) : projects.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  {t("projects.empty")}
                </p>
              ) : (
                projects.map((proj) => {
                  const isActive = activeProjectId === proj.id;
                  const isManaged = managePapersProjectId === proj.id;
                  return (
                    <div
                      key={proj.id}
                      onClick={() => setManagePapersProjectId(proj.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        isManaged
                          ? "border-indigo-400 bg-indigo-50/40"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: proj.color || "#935711" }}
                            />
                            <span className="truncate text-xs font-semibold text-slate-900">
                              {proj.name}
                            </span>
                            {isActive && (
                              <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                                {t("projects.activeBadge")}
                              </span>
                            )}
                          </div>
                          {proj.description && (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                              {proj.description}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap gap-2 text-[10px] text-slate-600 tabular-nums">
                            <span>{t("projects.paperCount", { count: proj.paper_count })}</span>
                            <span className="text-emerald-700">+{proj.included_count}</span>
                            <span className="text-amber-700">?{proj.maybe_count}</span>
                            <span className="text-rose-700">−{proj.excluded_count}</span>
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => setActiveProjectId(proj.id)}
                              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                            >
                              {t("projects.selectAction")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(proj)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                            title={t("projects.edit")}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteId === proj.id ? (
                            <button
                              type="button"
                              onClick={() => deleteMutation.mutate(proj.id)}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-700"
                              title={t("projects.deleteConfirm")}
                            >
                              {t("common.confirm")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(proj.id)}
                              className="rounded p-1 text-rose-600 hover:bg-rose-50"
                              title={t("common.delete")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Sağ sütun: Seçilen projeye havuzdan makale atama */}
          <div className="flex flex-col overflow-y-auto p-5 md:col-span-6">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                {t("projects.papersTitle", { count: memberPaperIds.size })}
              </h3>
            </div>
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={paperFilter}
                onChange={(e) => setPaperFilter(e.target.value)}
                placeholder={t("projects.searchPapersPlaceholder")}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>

            {!managePapersProjectId ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                {t("projects.empty")}
              </div>
            ) : (
              <ul className="space-y-1.5 overflow-y-auto">
                {filteredPoolPapers.map((p) => {
                  const checked = memberPaperIds.has(p.id);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() =>
                          toggleMemberMutation.mutate({
                            projectId: managePapersProjectId,
                            paperId: p.id,
                            isMember: checked,
                          })
                        }
                        className={`flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left text-xs transition ${
                          checked
                            ? "border-indigo-300 bg-indigo-50/50"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? "border-indigo-600 bg-indigo-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-1 font-medium text-slate-900">{p.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {p.authors[0] ?? "—"} {p.year ? `(${p.year})` : ""}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
