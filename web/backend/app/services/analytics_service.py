from __future__ import annotations

import json
import math
from typing import Any

from app.core.errors import BadRequestError
from app.core.i18n import Locale
from app.db.repository import WebResearchRepository as ResearchRepository
from app.db.vector_store import WebVectorStore as VectorStore
from app.models.schemas import (
    EdgeMetaAnalysisResponse,
    ForestStudyEffect,
    GroundingStatus,
    MethodCountItem,
    NeuralMapResponse,
    NeuralMapStats,
    NeuralNode,
    NeuralSynapse,
    OverviewAnalyticsResponse,
    ProjectPrismaSummary,
    RelationshipDirection,
    TopVariableItem,
    YearCountItem,
)
from app.services.graph_service import GraphService


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    return max(-1.0, min(1.0, dot))


class AnalyticsService:
    """Builds Synaptic Neural Map, edge Forest Plot meta-analysis, and workspace overview analytics."""

    def __init__(
        self,
        repo: ResearchRepository,
        vector_store: VectorStore,
        graph_service: GraphService,
    ) -> None:
        self.repo = repo
        self.vector_store = vector_store
        self.graph_service = graph_service

    def build_neural_map(
        self,
        *,
        project_id: str | None = None,
        include_claims: bool = True,
        semantic_threshold: float = 0.45,
        max_papers: int = 40,
        locale: Locale = "en",
    ) -> NeuralMapResponse:
        graph = self.graph_service.build_graph(project_id=project_id, locale=locale)
        allowed_ids = self.repo.list_allowed_paper_ids(project_id)
        uid = self.repo.user_id

        with self.repo.db.connect() as conn:
            if project_id:
                paper_rows = conn.execute(
                    """
                    SELECT p.*
                    FROM papers p
                    JOIN project_papers pp ON pp.paper_id = p.id
                    WHERE p.user_id = ? AND pp.user_id = ?
                      AND pp.project_id = ? AND pp.screening_status != 'excluded'
                      AND p.ingestion_status IN ('completed', 'partial')
                    ORDER BY CASE WHEN p.year IS NULL THEN 1 ELSE 0 END ASC, p.year DESC, p.created_at DESC
                    LIMIT ?
                    """,
                    (uid, uid, project_id, max_papers),
                ).fetchall()
            else:
                paper_rows = conn.execute(
                    """
                    SELECT * FROM papers
                    WHERE user_id = ? AND ingestion_status IN ('completed', 'partial')
                    ORDER BY CASE WHEN year IS NULL THEN 1 ELSE 0 END ASC, year DESC, created_at DESC
                    LIMIT ?
                    """,
                    (uid, max_papers),
                ).fetchall()

            selected_paper_ids = [str(r["id"]) for r in paper_rows]
            selected_set = set(selected_paper_ids)
            pv_rows = conn.execute(
                "SELECT * FROM paper_variables WHERE user_id = ?",
                (uid,),
            ).fetchall()
            claim_rows = (
                conn.execute(
                    """
                    SELECT * FROM claims
                    WHERE user_id = ?
                    ORDER BY grounding_score DESC, confidence_score DESC
                    """,
                    (uid,),
                ).fetchall()
                if include_claims
                else []
            )

        nodes: list[NeuralNode] = []
        synapses: list[NeuralSynapse] = []

        included_var_ids = {n.variable_id for n in graph.nodes}
        for gn in graph.nodes:
            nodes.append(
                NeuralNode(
                    id=f"var:{gn.variable_id}",
                    kind="concept",
                    label=gn.display_label,
                    subtitle=gn.canonical_name,
                    weight=round(1.0 + gn.paper_count * 0.45, 3),
                    variable_id=gn.variable_id,
                )
            )

        for edge in graph.edges:
            synapses.append(
                NeuralSynapse(
                    id=f"causal:{edge.edge_key}",
                    source=f"var:{edge.source_variable_id}",
                    target=f"var:{edge.target_variable_id}",
                    kind="causal",
                    weight=round(min(1.0, 0.35 + edge.total_studies * 0.15), 3),
                    direction=edge.dominant_direction,
                    has_contradiction=edge.has_contradiction,
                    label=f"n={edge.total_studies}",
                )
            )

        vars_by_paper: dict[str, set[str]] = {}
        seen_mentions: set[tuple[str, str]] = set()
        for pv in pv_rows:
            pid = str(pv["paper_id"])
            vid = str(pv["variable_id"])
            if pid not in selected_set or vid not in included_var_ids:
                continue
            vars_by_paper.setdefault(pid, set()).add(vid)
            pair = (pid, vid)
            if pair in seen_mentions:
                continue
            seen_mentions.add(pair)
            synapses.append(
                NeuralSynapse(
                    id=f"mention:{pid}:{vid}",
                    source=f"paper:{pid}",
                    target=f"var:{vid}",
                    kind="mentions",
                    weight=0.55,
                    label=str(pv["role"]),
                )
            )

        paper_count = 0
        for pr in paper_rows:
            pid = str(pr["id"])
            if allowed_ids is not None and pid not in allowed_ids:
                continue
            paper_count += 1
            authors = json.loads(pr["authors_json"] or "[]")
            first_author = authors[0].split()[-1] if authors and isinstance(authors[0], str) else ""
            sub = f"{first_author} ({pr['year']})" if first_author and pr["year"] else (str(pr["year"]) if pr["year"] else None)
            nodes.append(
                NeuralNode(
                    id=f"paper:{pid}",
                    kind="paper",
                    label=str(pr["title"]),
                    subtitle=sub,
                    weight=round(1.0 + len(vars_by_paper.get(pid, set())) * 0.25, 3),
                    paper_id=pid,
                    year=pr["year"],
                )
            )

        claim_count = 0
        claims_per_paper: dict[str, int] = {}
        for cr in claim_rows:
            pid = str(cr["paper_id"])
            if pid not in selected_set:
                continue
            cnt = claims_per_paper.get(pid, 0)
            if cnt >= 2:
                continue
            claims_per_paper[pid] = cnt + 1
            cid = str(cr["id"])
            claim_count += 1
            raw_text = str(cr["claim_text"]).strip()
            short_lbl = raw_text if len(raw_text) <= 72 else f"{raw_text[:69]}..."
            nodes.append(
                NeuralNode(
                    id=f"claim:{cid}",
                    kind="claim",
                    label=short_lbl,
                    subtitle=str(cr["claim_type"]),
                    weight=round(0.65 + float(cr["confidence_score"] or 0.5) * 0.35, 3),
                    paper_id=pid,
                    page_number=int(cr["page_number"]),
                    grounding_status=GroundingStatus(cr["grounding_status"] or "unverified"),
                    quote_snippet=cr["quote_snippet"] or raw_text,
                )
            )
            synapses.append(
                NeuralSynapse(
                    id=f"supclaim:{pid}:{cid}",
                    source=f"paper:{pid}",
                    target=f"claim:{cid}",
                    kind="supports_claim",
                    weight=0.5,
                    label=f"p.{cr['page_number']}",
                )
            )

        centroids = self.vector_store.compute_paper_centroids(selected_set)
        bridge_candidates: list[tuple[str, str, float]] = []
        ordered_pids = sorted(selected_set)
        for i in range(len(ordered_pids)):
            for j in range(i + 1, len(ordered_pids)):
                p1, p2 = ordered_pids[i], ordered_pids[j]
                if p1 in centroids and p2 in centroids:
                    sim = _cosine_similarity(centroids[p1], centroids[p2])
                    if sim >= semantic_threshold:
                        bridge_candidates.append((p1, p2, sim))
                else:
                    v1 = vars_by_paper.get(p1, set())
                    v2 = vars_by_paper.get(p2, set())
                    union = v1 | v2
                    inter = v1 & v2
                    if len(inter) >= 2 and union:
                        jaccard = len(inter) / len(union)
                        if jaccard >= 0.4:
                            bridge_candidates.append((p1, p2, jaccard))

        bridge_candidates.sort(key=lambda x: -x[2])
        bridges_per_paper: dict[str, int] = {}
        semantic_bridges = 0
        for p1, p2, sim in bridge_candidates:
            if bridges_per_paper.get(p1, 0) >= 3 or bridges_per_paper.get(p2, 0) >= 3:
                continue
            bridges_per_paper[p1] = bridges_per_paper.get(p1, 0) + 1
            bridges_per_paper[p2] = bridges_per_paper.get(p2, 0) + 1
            semantic_bridges += 1
            synapses.append(
                NeuralSynapse(
                    id=f"bridge:{p1}:{p2}",
                    source=f"paper:{p1}",
                    target=f"paper:{p2}",
                    kind="semantic_bridge",
                    weight=round(max(0.25, min(1.0, sim)), 3),
                    label=f"sim={sim:.2f}",
                )
            )

        return NeuralMapResponse(
            nodes=nodes,
            synapses=synapses,
            stats=NeuralMapStats(
                concept_count=len(graph.nodes),
                paper_count=paper_count,
                claim_count=claim_count,
                synapse_count=len(synapses),
                semantic_bridges=semantic_bridges,
            ),
        )

    def compute_edge_meta_analysis(
        self, edge_key: str, *, project_id: str | None = None
    ) -> EdgeMetaAnalysisResponse:
        if "->" not in edge_key:
            raise BadRequestError(
                error_code="INVALID_EDGE_KEY",
                message="Invalid edge key (expected source_id->target_id).",
                details={"edge_key": edge_key},
            )
        src_id, tgt_id = edge_key.split("->", 1)
        src_var = self.repo.get_variable(src_id.strip())
        tgt_var = self.repo.get_variable(tgt_id.strip())
        uid = self.repo.user_id

        excl_join = (
            "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id, uid] if project_id else []

        with self.repo.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT r.*, p.title AS paper_title, p.authors_json, p.year, p.sample_size
                FROM relationships r
                JOIN papers p ON p.id = r.paper_id
                {excl_join}
                WHERE r.user_id = ? AND p.user_id = ?
                  AND r.source_variable_id = ? AND r.target_variable_id = ?
                  AND r.effect_size IS NOT NULL
                ORDER BY CASE WHEN p.year IS NULL THEN 1 ELSE 0 END ASC, p.year DESC, LOWER(p.title) ASC
                """,
                [*proj_params, uid, uid, src_var.id, tgt_var.id],
            ).fetchall()

        raw_studies: list[dict[str, Any]] = []
        metrics_seen: list[str] = []
        seen_metric_norm: set[str] = set()
        total_n = 0

        for row in rows:
            es = float(row["effect_size"])
            n_val = row["sample_size"]
            metric = str(row["effect_metric"]).strip() if row["effect_metric"] else None
            if metric:
                if metric not in metrics_seen:
                    metrics_seen.append(metric)
                seen_metric_norm.add(metric.lower().strip())

            estimated_se = False
            if isinstance(n_val, int) and n_val >= 4:
                total_n += n_val
                metric_l = (metric or "").lower()
                if metric_l in ("d", "cohen's d", "cohens_d", "hedges_g"):
                    se = math.sqrt((4.0 / n_val) + ((es * es) / (2.0 * n_val)))
                elif abs(es) < 0.99:
                    se = max(0.01, (1.0 - es * es) / math.sqrt(n_val - 1))
                else:
                    se = max(0.05, 1.0 / math.sqrt(n_val))
            else:
                estimated_se = True
                se = 0.25

            inv_var = 1.0 / (se * se)
            raw_studies.append(
                {
                    "relationship_id": str(row["id"]),
                    "paper_id": str(row["paper_id"]),
                    "paper_title": str(row["paper_title"]),
                    "authors": json.loads(row["authors_json"] or "[]"),
                    "year": row["year"],
                    "sample_size": n_val,
                    "effect_size": round(es, 4),
                    "effect_metric": metric,
                    "direction": RelationshipDirection(row["direction"]),
                    "standard_error": round(se, 4),
                    "ci_low": round(es - 1.96 * se, 4),
                    "ci_high": round(es + 1.96 * se, 4),
                    "inv_var": inv_var,
                    "estimated_se": estimated_se,
                    "page_number": int(row["page_number"]),
                }
            )

        if not raw_studies:
            return EdgeMetaAnalysisResponse(
                edge_key=edge_key,
                source_label=src_var.display_label,
                target_label=tgt_var.display_label,
                study_count=0,
                total_sample_size=0,
                metrics_seen=[],
                mixed_metrics_warning=False,
                studies=[],
            )

        sum_w = sum(s["inv_var"] for s in raw_studies)
        pooled = sum(s["inv_var"] * s["effect_size"] for s in raw_studies) / sum_w
        pooled_se = 1.0 / math.sqrt(sum_w)
        ci_low = pooled - 1.96 * pooled_se
        ci_high = pooled + 1.96 * pooled_se

        q_stat: float | None = None
        i2: float | None = None
        if len(raw_studies) >= 2:
            q_stat = sum(
                s["inv_var"] * ((s["effect_size"] - pooled) ** 2) for s in raw_studies
            )
            df = len(raw_studies) - 1
            if q_stat > 0:
                i2 = round(max(0.0, ((q_stat - df) / q_stat) * 100.0), 1)
            else:
                i2 = 0.0
            q_stat = round(q_stat, 3)

        studies = [
            ForestStudyEffect(
                relationship_id=s["relationship_id"],
                paper_id=s["paper_id"],
                paper_title=s["paper_title"],
                authors=s["authors"],
                year=s["year"],
                sample_size=s["sample_size"],
                effect_size=s["effect_size"],
                effect_metric=s["effect_metric"],
                direction=s["direction"],
                standard_error=s["standard_error"],
                ci_low=s["ci_low"],
                ci_high=s["ci_high"],
                weight_pct=round((s["inv_var"] / sum_w) * 100.0, 1),
                estimated_se=s["estimated_se"],
                page_number=s["page_number"],
            )
            for s in raw_studies
        ]

        return EdgeMetaAnalysisResponse(
            edge_key=edge_key,
            source_label=src_var.display_label,
            target_label=tgt_var.display_label,
            study_count=len(studies),
            total_sample_size=total_n,
            pooled_effect=round(pooled, 4),
            ci_low=round(ci_low, 4),
            ci_high=round(ci_high, 4),
            heterogeneity_q=q_stat,
            heterogeneity_i2=i2,
            metrics_seen=metrics_seen,
            mixed_metrics_warning=len(seen_metric_norm) > 1,
            studies=studies,
        )

    def build_overview(
        self, *, project_id: str | None = None, locale: Locale = "en"
    ) -> OverviewAnalyticsResponse:
        graph = self.graph_service.build_graph(project_id=project_id, locale=locale)
        prisma_summary: ProjectPrismaSummary | None = (
            self.repo.get_project_prisma_summary(project_id) if project_id else None
        )
        uid = self.repo.user_id

        excl_join = (
            "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id, uid] if project_id else []

        with self.repo.db.connect() as conn:
            paper_rows = conn.execute(
                f"SELECT p.* FROM papers p {excl_join} WHERE p.user_id = ?",
                [*proj_params, uid],
            ).fetchall()
            rel_rows = conn.execute(
                f"SELECT r.grounding_status FROM relationships r JOIN papers p ON p.id = r.paper_id {excl_join} WHERE r.user_id = ? AND p.user_id = ?",
                [*proj_params, uid, uid],
            ).fetchall()
            scale_rows = conn.execute(
                f"SELECT s.grounding_status FROM scales s JOIN papers p ON p.id = s.paper_id {excl_join} WHERE s.user_id = ? AND p.user_id = ?",
                [*proj_params, uid, uid],
            ).fetchall()
            claim_rows = conn.execute(
                f"SELECT c.grounding_status FROM claims c JOIN papers p ON p.id = c.paper_id {excl_join} WHERE c.user_id = ? AND p.user_id = ?",
                [*proj_params, uid, uid],
            ).fetchall()
            if project_id:
                drafts_cnt_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM drafts WHERE user_id = ? AND project_id = ?",
                    (uid, project_id),
                ).fetchone()
            else:
                drafts_cnt_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM drafts WHERE user_id = ?",
                    (uid,),
                ).fetchone()

        total_papers = len(paper_rows)
        completed_papers = sum(1 for r in paper_rows if r["ingestion_status"] == "completed")
        total_drafts = int(drafts_cnt_row["cnt"]) if drafts_cnt_row else 0

        year_counts: dict[int, int] = {}
        method_counts: dict[str, int] = {}
        for pr in paper_rows:
            if isinstance(pr["year"], int):
                yr = int(pr["year"])
                year_counts[yr] = year_counts.get(yr, 0) + 1
            for m in json.loads(pr["statistical_methods_json"] or "[]"):
                if isinstance(m, str) and m.strip():
                    key = m.strip()
                    method_counts[key] = method_counts.get(key, 0) + 1

        all_statuses = [
            str(r["grounding_status"] or "unverified")
            for r in (*rel_rows, *scale_rows, *claim_rows)
        ]
        total_g = len(all_statuses)
        if total_g > 0:
            v_cnt = sum(1 for s in all_statuses if s == "verified")
            p_cnt = sum(1 for s in all_statuses if s == "partial")
            u_cnt = total_g - v_cnt - p_cnt
            v_pct = round((v_cnt / total_g) * 100.0, 1)
            p_pct = round((p_cnt / total_g) * 100.0, 1)
            u_pct = round((u_cnt / total_g) * 100.0, 1)
        else:
            v_pct = p_pct = u_pct = 0.0

        top_variables = [
            TopVariableItem(
                variable_id=n.variable_id,
                display_label=n.display_label,
                paper_count=n.paper_count,
            )
            for n in sorted(graph.nodes, key=lambda x: (-x.paper_count, x.display_label))[:8]
        ]

        return OverviewAnalyticsResponse(
            project_id=project_id,
            total_papers=total_papers,
            completed_papers=completed_papers,
            total_variables=len(graph.nodes),
            total_relationships=len(rel_rows),
            total_scales=len(scale_rows),
            total_claims=len(claim_rows),
            total_drafts=total_drafts,
            grounding_verified_pct=v_pct,
            grounding_partial_pct=p_pct,
            grounding_unverified_pct=u_pct,
            contradiction_count=len(graph.contradictions),
            gap_count=len(graph.gaps),
            papers_by_year=[
                YearCountItem(year=y, count=c) for y, c in sorted(year_counts.items())
            ],
            top_methods=[
                MethodCountItem(method=m, count=c)
                for m, c in sorted(method_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:8]
            ],
            top_variables=top_variables,
            top_gaps=graph.gaps[:4],
            prisma_summary=prisma_summary,
        )
