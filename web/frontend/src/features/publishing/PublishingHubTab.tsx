import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FileArchive,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { safeHttpUrl } from "@/lib/safeUrl";
import {
  clearPublishingToken,
  loadPublishingTokens,
  savePublishingTokens,
} from "@/lib/publishingTokens";
import type { SubmissionPackageTarget } from "@/types/contracts";

type DepositTab = "zenodo" | "osf" | "orcid" | "package";

export function PublishingHubTab() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  // Academic identity state
  const [orcidId, setOrcidId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [openalexId, setOpenalexId] = useState("");
  const [s2Id, setS2Id] = useState("");
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  // Specific publication checker state
  const [checkDoi, setCheckDoi] = useState("");
  const [checkTitle, setCheckTitle] = useState("");
  const [checkPaperId, setCheckPaperId] = useState("");
  const [checkError, setCheckError] = useState<string | null>(null);

  // Auto-deposit / packager state
  const [depositTab, setDepositTab] = useState<DepositTab>("zenodo");
  const [sourceType, setSourceType] = useState<"upload" | "paper" | "draft">("upload");
  const [selectedPaperId, setSelectedPaperId] = useState("");
  const [selectedDraftId, setSelectedDraftId] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const [depTitle, setDepTitle] = useState("");
  const [depAuthors, setDepAuthors] = useState("");
  const [depAbstract, setDepAbstract] = useState("");
  const [depKeywords, setDepKeywords] = useState("");
  const [depLicense, setDepLicense] = useState("cc-by-4.0");
  const [depDoi, setDepDoi] = useState("");
  const [depYear, setDepYear] = useState(String(new Date().getFullYear()));
  const [depVenue, setDepVenue] = useState("");
  const [publishImmediately, setPublishImmediately] = useState(false);
  const [osfPublic, setOsfPublic] = useState(false);
  const [packageTarget, setPackageTarget] = useState<SubmissionPackageTarget>("arxiv");

  // Browser-only BYOK tokens
  const initialTokens = loadPublishingTokens();
  const [zenodoToken, setZenodoToken] = useState(initialTokens.zenodoToken);
  const [zenodoSandbox, setZenodoSandbox] = useState(initialTokens.zenodoSandbox);
  const [osfToken, setOsfToken] = useState(initialTokens.osfToken);
  const [orcidToken, setOrcidToken] = useState(initialTokens.orcidToken);

  const [depositNotice, setDepositNotice] = useState<string | null>(null);
  const [depositError, setDepositError] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["publishing-overview"],
    queryFn: () => apiClient.getPublishingOverview(),
  });

  const papersQuery = useQuery({
    queryKey: ["papers", "publishing-picker"],
    queryFn: () => apiClient.getPapers({ limit: 100 }),
  });

  const draftsQuery = useQuery({
    queryKey: ["drafts", "publishing-picker"],
    queryFn: () => apiClient.getDrafts(),
  });

  useEffect(() => {
    const p = overviewQuery.data?.profile;
    if (!p) return;
    if (!orcidId && p.orcid_id) setOrcidId(p.orcid_id);
    if (!displayName && p.display_name) setDisplayName(p.display_name);
    if (!openalexId && p.openalex_author_id) setOpenalexId(p.openalex_author_id);
    if (!s2Id && p.semantic_scholar_id) setS2Id(p.semantic_scholar_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overviewQuery.data?.profile]);

  const invalidateOverview = () => {
    void queryClient.invalidateQueries({ queryKey: ["publishing-overview"] });
  };

  const syncMutation = useMutation({
    mutationFn: () =>
      apiClient.syncAcademicProfile({
        orcid_id: orcidId.trim() || null,
        display_name: displayName.trim() || null,
        openalex_author_id: openalexId.trim() || null,
        semantic_scholar_id: s2Id.trim() || null,
      }),
    onSuccess: (res) => {
      setSyncWarnings(res.warnings ?? []);
      setProfileNotice(t("publishing.syncSuccess", { count: res.synced_count }));
      invalidateOverview();
    },
    onError: (err) => {
      setProfileNotice(null);
      setSyncWarnings([
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      ]);
    },
  });

  const checkMutation = useMutation({
    mutationFn: () =>
      apiClient.checkPublicationStatus({
        doi: checkDoi.trim() || null,
        title: checkTitle.trim() || null,
        paper_id: checkPaperId || null,
        save_to_tracker: true,
      }),
    onSuccess: () => {
      setCheckError(null);
      invalidateOverview();
    },
    onError: (err) => {
      setCheckError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      );
    },
  });

  const deleteTrackedMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteTrackedPublication(id),
    onSuccess: () => invalidateOverview(),
  });

  const zenodoMutation = useMutation({
    mutationFn: () => {
      savePublishingTokens({ zenodoToken, zenodoSandbox });
      return apiClient.depositToZenodo({
        token: zenodoToken.trim(),
        title: depTitle.trim(),
        description: depAbstract.trim() || depTitle.trim(),
        authors: depAuthors.trim(),
        keywords: depKeywords.trim(),
        license_id: depLicense,
        upload_type: "publication",
        publication_type: "preprint",
        sandbox: zenodoSandbox,
        publish_immediately: publishImmediately,
        paper_id: sourceType === "paper" ? selectedPaperId || null : null,
        draft_id: sourceType === "draft" ? selectedDraftId || null : null,
        file: sourceType === "upload" ? uploadFile : null,
      });
    },
    onSuccess: (rec) => {
      setDepositError(null);
      setDepositNotice(
        t("publishing.depositSuccess", {
          platform: rec.platform,
          doi: rec.doi ?? rec.remote_id ?? "—",
        }),
      );
      invalidateOverview();
    },
    onError: (err) => {
      setDepositNotice(null);
      setDepositError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      );
    },
  });

  const osfMutation = useMutation({
    mutationFn: () => {
      savePublishingTokens({ osfToken });
      return apiClient.depositToOsf({
        token: osfToken.trim(),
        title: depTitle.trim(),
        description: depAbstract.trim(),
        public: osfPublic,
        paper_id: sourceType === "paper" ? selectedPaperId || null : null,
        draft_id: sourceType === "draft" ? selectedDraftId || null : null,
        file: sourceType === "upload" ? uploadFile : null,
      });
    },
    onSuccess: (rec) => {
      setDepositError(null);
      setDepositNotice(
        t("publishing.depositSuccess", {
          platform: rec.platform,
          doi: rec.remote_id ?? "—",
        }),
      );
      invalidateOverview();
    },
    onError: (err) => {
      setDepositNotice(null);
      setDepositError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      );
    },
  });

  const orcidMutation = useMutation({
    mutationFn: () => {
      savePublishingTokens({ orcidToken });
      return apiClient.pushWorkToOrcid(orcidToken.trim(), {
        orcid_id: orcidId.trim(),
        title: depTitle.trim(),
        doi: depDoi.trim() || null,
        year: Number(depYear) || null,
        venue: depVenue.trim() || null,
        work_type: "journal-article",
        paper_id: sourceType === "paper" ? selectedPaperId || null : null,
        draft_id: sourceType === "draft" ? selectedDraftId || null : null,
      });
    },
    onSuccess: (rec) => {
      setDepositError(null);
      setDepositNotice(
        t("publishing.depositSuccess", {
          platform: rec.platform,
          doi: rec.remote_id ?? "—",
        }),
      );
      invalidateOverview();
    },
    onError: (err) => {
      setDepositNotice(null);
      setDepositError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      );
    },
  });

  const packageMutation = useMutation({
    mutationFn: () =>
      apiClient.downloadSubmissionPackage({
        target: packageTarget,
        title: depTitle.trim() || "Manuscript",
        authors: depAuthors
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        abstract: depAbstract.trim(),
        keywords: depKeywords
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        license_id: depLicense,
        draft_id: sourceType === "draft" ? selectedDraftId || null : null,
        paper_id: sourceType === "paper" ? selectedPaperId || null : null,
      }),
    onSuccess: () => {
      setDepositError(null);
      setDepositNotice(t("publishing.packageDownloaded", { target: packageTarget.toUpperCase() }));
    },
    onError: (err) => {
      setDepositNotice(null);
      setDepositError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err),
      );
    },
  });

  const profile = overviewQuery.data?.profile ?? null;
  const publications = overviewQuery.data?.publications ?? [];
  const deposits = overviewQuery.data?.deposits ?? [];
  const papers = papersQuery.data?.items ?? [];
  const drafts = draftsQuery.data ?? [];

  return (
    <div className="h-full overflow-y-auto bg-[#faf7f2] p-5 text-[#231d16]">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-[#dfd4c1] bg-white/90 p-5 shadow-2xs">
          <div>
            <div className="flex items-center gap-2">
              <Globe className="h-5 w-5 text-[#935711]" />
              <h1 className="text-lg font-semibold text-[#231d16]">{t("publishing.title")}</h1>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#6b5d4d]">
              {t("publishing.subtitle")}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("publishing.byokBadge")}
          </span>
        </div>

        {/* Section 1: Academic Identity & Sync */}
        <section className="rounded-2xl border border-[#dfd4c1] bg-white/90 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#935711]" />
              <h2 className="text-sm font-semibold">{t("publishing.profileTitle")}</h2>
            </div>
            {profile?.last_synced_at && (
              <span className="text-[11px] text-[#6b5d4d]">
                {t("publishing.lastSynced", { time: profile.last_synced_at.slice(0, 16).replace("T", " ") })}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">ORCID ID</span>
              <input
                type="text"
                value={orcidId}
                onChange={(e) => setOrcidId(e.target.value)}
                placeholder="0000-0002-1825-0097"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("publishing.displayName")}</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ada Lovelace"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">OpenAlex Author ID</span>
              <input
                type="text"
                value={openalexId}
                onChange={(e) => setOpenalexId(e.target.value)}
                placeholder="A5023888391"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">Semantic Scholar ID</span>
              <input
                type="text"
                value={s2Id}
                onChange={(e) => setS2Id(e.target.value)}
                placeholder="1741101"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
            >
              {syncMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {syncMutation.isPending ? t("publishing.syncing") : t("publishing.syncBtn")}
            </button>
            {profileNotice && <span className="text-xs font-medium text-emerald-700">{profileNotice}</span>}
            {profile && (
              <div className="ml-auto flex flex-wrap gap-2 text-xs">
                <span className="rounded-full border border-[#dfd4c1] bg-[#f7f2ea] px-2.5 py-1 font-medium">
                  {t("publishing.statWorks", { count: profile.works_count })}
                </span>
                <span className="rounded-full border border-[#dfd4c1] bg-[#f7f2ea] px-2.5 py-1 font-medium">
                  {t("publishing.statCitations", { count: profile.cited_by_count })}
                </span>
                <span className="rounded-full border border-[#dfd4c1] bg-[#f7f2ea] px-2.5 py-1 font-medium">
                  h-index: {profile.h_index}
                </span>
              </div>
            )}
          </div>

          {syncWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {syncWarnings.join(" · ")}
            </div>
          )}
        </section>

        {/* Section 2: Check Specific Paper Across 8 APIs */}
        <section className="rounded-2xl border border-[#dfd4c1] bg-white/90 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-[#935711]" />
            <h2 className="text-sm font-semibold">{t("publishing.checkerTitle")}</h2>
          </div>
          <p className="text-xs text-[#6b5d4d]">{t("publishing.checkerDesc")}</p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={checkDoi}
              onChange={(e) => setCheckDoi(e.target.value)}
              placeholder="DOI (e.g. 10.1037/amp0000123)"
              className="rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
            />
            <input
              type="text"
              value={checkTitle}
              onChange={(e) => setCheckTitle(e.target.value)}
              placeholder={t("publishing.paperTitlePlaceholder")}
              className="rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
            />
            <select
              value={checkPaperId}
              onChange={(e) => setCheckPaperId(e.target.value)}
              className="rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
            >
              <option value="">{t("publishing.selectLibraryPaper")}</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title.slice(0, 60)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => checkMutation.mutate()}
              disabled={checkMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2e6f5b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#235747] disabled:opacity-50"
            >
              {checkMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              {checkMutation.isPending ? t("publishing.checking") : t("publishing.checkBtn")}
            </button>
            {checkError && <span className="text-xs text-rose-700">{checkError}</span>}
          </div>

          {/* Tracked Publications List */}
          {publications.length > 0 ? (
            <div className="space-y-3 pt-2">
              {publications.map((pub) => (
                <article
                  key={pub.id}
                  className="rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[#231d16]">{pub.title}</h3>
                        <span className="rounded-full border border-[#d6c9b4] bg-white px-2 py-0.5 text-[10px] font-medium uppercase text-[#5f5242]">
                          {pub.publication_status}
                        </span>
                        {pub.is_open_access && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                            Open Access
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6b5d4d]">
                        {[pub.year, pub.venue, pub.doi ? `DOI: ${pub.doi}` : null, `${pub.citation_count} cites`]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteTrackedMutation.mutate(pub.id)}
                      aria-label={t("common.delete")}
                      className="rounded p-1 text-[#7b6c5a] hover:bg-[#ebe1d0] hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Platform Status Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(pub.platforms).map(([key, item]) => {
                      const isRateLimited = !item.found && item.status === "rate_limited";
                      const isTimeout = !item.found && item.status === "timeout";
                      const isUnavailable = !item.found && item.status === "unavailable";
                      const isWarning =
                        !item.found && (isRateLimited || isTimeout || isUnavailable || Boolean(item.error));
                      const statusNote = isRateLimited
                        ? t("publishing.status.rateLimited")
                        : isTimeout
                          ? t("publishing.status.timeout")
                          : isUnavailable
                            ? t("publishing.status.unavailable")
                            : null;
                      return (
                        <a
                          key={key}
                          href={safeHttpUrl(item.url)}
                          target={safeHttpUrl(item.url) ? "_blank" : undefined}
                          rel="noopener noreferrer"
                          title={item.error ?? item.status ?? undefined}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            item.found
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : isWarning
                                ? "border-amber-200 bg-amber-50 text-amber-800"
                                : "border-[#e1d6c3] bg-white text-[#7a6b59]"
                          }`}
                        >
                          {item.found ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : isWarning ? (
                            <AlertCircle className="h-3 w-3 text-amber-700" />
                          ) : (
                            <XCircle className="h-3 w-3 opacity-60" />
                          )}
                          <span>{item.label}</span>
                          {item.citations !== null && item.citations !== undefined && (
                            <span className="font-mono text-[10px]">({item.citations})</span>
                          )}
                          {statusNote && (
                            <span className="text-[10px] opacity-90">· {statusNote}</span>
                          )}
                        </a>
                      );
                    })}
                  </div>

                  {/* Manual verification links (closed platforms) */}
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <span className="text-[#6b5d4d]">{t("publishing.manualVerifyLabel")}</span>
                    {Object.entries(pub.external_links).map(([name, url]) => (
                      <a
                        key={name}
                        href={safeHttpUrl(url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#d6c9b4] bg-white px-2 py-0.5 font-medium text-[#935711] hover:bg-[#f2ebe0]"
                      >
                        <span>
                          {name === "google_scholar"
                            ? "Google Scholar"
                            : name === "researchgate"
                              ? "ResearchGate"
                              : "Academia.edu"}
                        </span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    ))}
                  </div>

                  {pub.copyright_guidance && (
                    <p className="flex items-start gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-950">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <span>{pub.copyright_guidance}</span>
                    </p>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-[#d9ccb4] bg-[#faf7f2] p-4 text-center text-xs text-[#6b5d4d]">
              {t("publishing.emptyTracker")}
            </p>
          )}
        </section>

        {/* Section 3: Auto-Deposit (BYOK) & Ready-to-Submit Packager */}
        <section className="rounded-2xl border border-[#dfd4c1] bg-white/90 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CloudUpload className="h-4 w-4 text-[#935711]" />
              <h2 className="text-sm font-semibold">{t("publishing.depositTitle")}</h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "zenodo", label: "Zenodo (DOI)" },
                  { id: "osf", label: "OSF" },
                  { id: "orcid", label: "ORCID Sync" },
                  { id: "package", label: t("publishing.tabPackage") },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setDepositTab(tab.id);
                    setDepositNotice(null);
                    setDepositError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    depositTab === tab.id
                      ? "bg-[#935711] text-white"
                      : "border border-[#dfd4c1] bg-[#faf7f2] text-[#4f4234] hover:bg-[#efe6d6]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-xs text-[#6b5d4d]">{t("publishing.depositHonestNote")}</p>

          {/* Shared metadata form */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-[#4f4234]">{t("publishing.workTitle")}</span>
              <input
                type="text"
                value={depTitle}
                onChange={(e) => setDepTitle(e.target.value)}
                placeholder={t("publishing.workTitlePlaceholder")}
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("publishing.license")}</span>
              <select
                value={depLicense}
                onChange={(e) => setDepLicense(e.target.value)}
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              >
                <option value="cc-by-4.0">CC BY 4.0</option>
                <option value="cc-by-nc-4.0">CC BY-NC 4.0</option>
                <option value="cc0-1.0">CC0 1.0 (Public Domain)</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("publishing.authors")}</span>
              <input
                type="text"
                value={depAuthors}
                onChange={(e) => setDepAuthors(e.target.value)}
                placeholder="Ada Lovelace, Alan Turing"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("publishing.keywords")}</span>
              <input
                type="text"
                value={depKeywords}
                onChange={(e) => setDepKeywords(e.target.value)}
                placeholder="remote work, autonomy"
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("publishing.sourceFile")}</span>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as "upload" | "paper" | "draft")}
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              >
                <option value="upload">{t("publishing.sourceUpload")}</option>
                <option value="paper">{t("publishing.sourcePaper")}</option>
                <option value="draft">{t("publishing.sourceDraft")}</option>
              </select>
            </label>
          </div>

          {sourceType === "upload" && (
            <input
              type="file"
              accept=".pdf,.md,.tex,.zip,.csv"
              onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-[#4f4234] file:mr-3 file:rounded-lg file:border file:border-[#d6c9b4] file:bg-[#f4eee4] file:px-3 file:py-1.5 file:text-xs file:font-medium hover:file:bg-[#e9dfd0]"
            />
          )}
          {sourceType === "paper" && (
            <select
              value={selectedPaperId}
              onChange={(e) => setSelectedPaperId(e.target.value)}
              className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
            >
              <option value="">{t("publishing.selectLibraryPaper")}</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
          {sourceType === "draft" && (
            <select
              value={selectedDraftId}
              onChange={(e) => setSelectedDraftId(e.target.value)}
              className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
            >
              <option value="">{t("publishing.selectDraft")}</option>
              {drafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          )}

          <textarea
            rows={2}
            value={depAbstract}
            onChange={(e) => setDepAbstract(e.target.value)}
            placeholder={t("publishing.abstractPlaceholder")}
            className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
          />

          {/* Deposit target controls */}
          {depositTab === "zenodo" && (
            <div className="space-y-3 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  autoComplete="off"
                  value={zenodoToken}
                  onChange={(e) => setZenodoToken(e.target.value)}
                  placeholder={t("publishing.zenodoTokenPlaceholder")}
                  className="flex-1 rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    clearPublishingToken("zenodoToken");
                    setZenodoToken("");
                  }}
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#6b4226] hover:bg-[#efe5d5]"
                >
                  {t("settings.clearKeyBtn")}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={zenodoSandbox}
                    onChange={(e) => setZenodoSandbox(e.target.checked)}
                  />
                  <span>{t("publishing.zenodoSandboxLabel")}</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={publishImmediately}
                    onChange={(e) => setPublishImmediately(e.target.checked)}
                  />
                  <span>{t("publishing.publishImmediatelyLabel")}</span>
                </label>
              </div>
              <button
                type="button"
                disabled={zenodoMutation.isPending || !depTitle.trim() || !zenodoToken.trim()}
                onClick={() => zenodoMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                {zenodoMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="h-3.5 w-3.5" />
                )}
                {zenodoSandbox ? t("publishing.depositZenodoSandboxBtn") : t("publishing.depositZenodoBtn")}
              </button>
            </div>
          )}

          {depositTab === "osf" && (
            <div className="space-y-3 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  autoComplete="off"
                  value={osfToken}
                  onChange={(e) => setOsfToken(e.target.value)}
                  placeholder={t("publishing.osfTokenPlaceholder")}
                  className="flex-1 rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    clearPublishingToken("osfToken");
                    setOsfToken("");
                  }}
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#6b4226] hover:bg-[#efe5d5]"
                >
                  {t("settings.clearKeyBtn")}
                </button>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={osfPublic}
                  onChange={(e) => setOsfPublic(e.target.checked)}
                />
                <span>{t("publishing.osfPublicLabel")}</span>
              </label>
              <div>
                <button
                  type="button"
                  disabled={osfMutation.isPending || !depTitle.trim() || !osfToken.trim()}
                  onClick={() => osfMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {t("publishing.depositOsfBtn")}
                </button>
              </div>
            </div>
          )}

          {depositTab === "orcid" && (
            <div className="space-y-3 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  autoComplete="off"
                  value={orcidToken}
                  onChange={(e) => setOrcidToken(e.target.value)}
                  placeholder={t("publishing.orcidTokenPlaceholder")}
                  className="flex-1 rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    clearPublishingToken("orcidToken");
                    setOrcidToken("");
                  }}
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#6b4226] hover:bg-[#efe5d5]"
                >
                  {t("settings.clearKeyBtn")}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  value={depDoi}
                  onChange={(e) => setDepDoi(e.target.value)}
                  placeholder="DOI"
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={depYear}
                  onChange={(e) => setDepYear(e.target.value)}
                  placeholder="Year"
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={depVenue}
                  onChange={(e) => setDepVenue(e.target.value)}
                  placeholder="Journal / Venue"
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                />
              </div>
              <button
                type="button"
                disabled={
                  orcidMutation.isPending || !orcidId.trim() || !depTitle.trim() || !orcidToken.trim()
                }
                onClick={() => orcidMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                {t("publishing.pushOrcidBtn")}
              </button>
            </div>
          )}

          {depositTab === "package" && (
            <div className="space-y-3 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
              <p className="text-xs text-[#6b5d4d]">{t("publishing.packageNote")}</p>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={packageTarget}
                  onChange={(e) => setPackageTarget(e.target.value as SubmissionPackageTarget)}
                  className="rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs"
                >
                  <option value="arxiv">arXiv</option>
                  <option value="biorxiv">bioRxiv / medRxiv</option>
                  <option value="journal">{t("publishing.packageJournal")}</option>
                </select>
                <button
                  type="button"
                  disabled={packageMutation.isPending || !depTitle.trim()}
                  onClick={() => packageMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2e6f5b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#235747] disabled:opacity-50"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  {t("publishing.downloadPackageBtn")}
                </button>
              </div>
            </div>
          )}

          {depositNotice && <p className="text-xs font-medium text-emerald-700">{depositNotice}</p>}
          {depositError && <p className="text-xs font-medium text-rose-700">{depositError}</p>}

          {/* Deposit History */}
          {deposits.length > 0 && (
            <div className="border-t border-[#e8decb] pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#6b5d4d]">
                {t("publishing.historyTitle")}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#e3d8c6] text-[#6b5d4d]">
                    <tr>
                      <th className="py-1.5 pr-3">Platform</th>
                      <th className="py-1.5 pr-3">Title</th>
                      <th className="py-1.5 pr-3">Status</th>
                      <th className="py-1.5 pr-3">DOI / ID</th>
                      <th className="py-1.5">Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deposits.map((d) => (
                      <tr key={d.id} className="border-b border-[#f0e8db]">
                        <td className="py-1.5 pr-3 font-medium">{d.platform}</td>
                        <td className="py-1.5 pr-3">{d.title}</td>
                        <td className="py-1.5 pr-3 uppercase text-[10px]">{d.status}</td>
                        <td className="py-1.5 pr-3 font-mono text-[11px]">
                          {d.doi ?? d.remote_id ?? "—"}
                        </td>
                        <td className="py-1.5">
                          {d.remote_url ? (
                            <a
                              href={safeHttpUrl(d.remote_url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#935711] underline"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
