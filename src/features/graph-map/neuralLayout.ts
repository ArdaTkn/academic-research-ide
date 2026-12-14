import type { NeuralNode, NeuralSynapse } from "@/types/contracts";

export interface PositionedNeuralNode extends NeuralNode {
  x: number;
  y: number;
  radius: number;
}

/**
 * Deterministic spring-orbit layout placing concept soma near the core,
 * paper neurons on a middle orbit pulled toward shared constructs,
 * and claim neurons haloed near their parent paper.
 */
export function computeNeuralLayout(
  nodes: NeuralNode[],
  synapses: NeuralSynapse[],
): Record<string, PositionedNeuralNode> {
  if (nodes.length === 0) return {};

  const concepts = nodes.filter((n) => n.kind === "concept");
  const papers = nodes.filter((n) => n.kind === "paper");
  const claims = nodes.filter((n) => n.kind === "claim");

  const pos = new Map<string, { x: number; y: number }>();

  // 1. Kavram nöronlarını iç yörüngeye yerleştir
  const cCount = Math.max(1, concepts.length);
  const conceptRadius = Math.min(230, 120 + cCount * 14);
  const paperOrbit = conceptRadius + 185;
  const claimOrbit = paperOrbit + 115;
  concepts.forEach((n, idx) => {
    const angle = (idx / cCount) * Math.PI * 2 - Math.PI / 2;
    const r = concepts.length === 1 ? 0 : conceptRadius * (0.88 + (idx % 2) * 0.22);
    pos.set(n.id, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  });

  // Komşuluk haritası (makale -> kavramlar)
  const conceptsOfPaper = new Map<string, string[]>();
  const parentOfClaim = new Map<string, string>();
  for (const syn of synapses) {
    if (syn.kind === "mentions") {
      const list = conceptsOfPaper.get(syn.source) ?? [];
      list.push(syn.target);
      conceptsOfPaper.set(syn.source, list);
    } else if (syn.kind === "supports_claim") {
      parentOfClaim.set(syn.target, syn.source);
    }
  }

  // 2. Makale nöronlarını bağlı kavramların ağırlık merkezine doğru yerleştir
  const pCount = Math.max(1, papers.length);
  papers.forEach((p, idx) => {
    const linked = conceptsOfPaper.get(p.id) ?? [];
    const fallbackAngle = (idx / pCount) * Math.PI * 2 + 0.35;
    if (linked.length > 0) {
      let cx = 0;
      let cy = 0;
      for (const cid of linked) {
        const pt = pos.get(cid);
        if (pt) {
          cx += pt.x;
          cy += pt.y;
        }
      }
      cx /= linked.length;
      cy /= linked.length;
      const dist = Math.hypot(cx, cy);
      if (dist > 10) {
        const scale = (dist + 185) / dist;
        pos.set(p.id, {
          x: cx * scale + Math.cos(fallbackAngle) * 34,
          y: cy * scale + Math.sin(fallbackAngle) * 34,
        });
        return;
      }
    }
    const r = paperOrbit + (idx % 3) * 38;
    pos.set(p.id, { x: Math.cos(fallbackAngle) * r, y: Math.sin(fallbackAngle) * r });
  });

  // 3. İddia nöronlarını bağlı oldukları makale nöronunun çevresine yerleştir
  const claimIdxPerPaper = new Map<string, number>();
  claims.forEach((c, idx) => {
    const parentId = parentOfClaim.get(c.id);
    const parentPt = parentId ? pos.get(parentId) : undefined;
    const localIdx = parentId ? claimIdxPerPaper.get(parentId) ?? 0 : idx;
    if (parentId) claimIdxPerPaper.set(parentId, localIdx + 1);
    if (parentPt) {
      const outAngle = Math.atan2(parentPt.y, parentPt.x) + (localIdx === 0 ? -0.42 : 0.42);
      pos.set(c.id, {
        x: parentPt.x + Math.cos(outAngle) * 105,
        y: parentPt.y + Math.sin(outAngle) * 105,
      });
    } else {
      const a = (idx / Math.max(1, claims.length)) * Math.PI * 2;
      pos.set(c.id, { x: Math.cos(a) * claimOrbit, y: Math.sin(a) * claimOrbit });
    }
  });

  // 4. Hafif deterministik itme + çekme relaksasyonu (çakışmaları önler)
  const ids = nodes.map((n) => n.id);
  const minDist = (a: NeuralNode, b: NeuralNode) =>
    a.kind === "concept" || b.kind === "concept" ? 118 : 88;

  for (let iter = 0; iter < 60; iter += 1) {
    const forces = new Map<string, { fx: number; fy: number }>();
    for (const id of ids) forces.set(id, { fx: 0, fy: 0 });

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const na = nodes[i];
        const nb = nodes[j];
        const pa = pos.get(na.id)!;
        const pb = pos.get(nb.id)!;
        let dx = pb.x - pa.x;
        let dy = pb.y - pa.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) {
          dx = (i % 2 === 0 ? 1 : -1) * 0.5;
          dy = 0.5;
          d = Math.hypot(dx, dy);
        }
        const target = minDist(na, nb);
        if (d < target) {
          const push = ((target - d) / target) * 6.5;
          const ux = (dx / d) * push;
          const uy = (dy / d) * push;
          forces.get(na.id)!.fx -= ux;
          forces.get(na.id)!.fy -= uy;
          forces.get(nb.id)!.fx += ux;
          forces.get(nb.id)!.fy += uy;
        }
      }
    }

    for (const syn of synapses) {
      const pa = pos.get(syn.source);
      const pb = pos.get(syn.target);
      if (!pa || !pb) continue;
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const d = Math.hypot(dx, dy) || 1;
      const ideal = syn.kind === "supports_claim" ? 108 : syn.kind === "causal" ? 215 : 168;
      const pull = (d - ideal) * 0.035 * Math.max(0.3, syn.weight);
      const ux = (dx / d) * pull;
      const uy = (dy / d) * pull;
      forces.get(syn.source)!.fx += ux;
      forces.get(syn.source)!.fy += uy;
      forces.get(syn.target)!.fx -= ux;
      forces.get(syn.target)!.fy -= uy;
    }

    for (const n of nodes) {
      const p = pos.get(n.id)!;
      const f = forces.get(n.id)!;
      // Merkeze çok hafif yerçekimi
      p.x = Math.max(-620, Math.min(620, p.x + Math.max(-18, Math.min(18, f.fx - p.x * 0.008))));
      p.y = Math.max(-410, Math.min(410, p.y + Math.max(-18, Math.min(18, f.fy - p.y * 0.008))));
    }
  }

  const out: Record<string, PositionedNeuralNode> = {};
  for (const n of nodes) {
    const pt = pos.get(n.id) ?? { x: 0, y: 0 };
    const radius =
      n.kind === "concept"
        ? Math.min(26, 13 + n.weight * 2.1)
        : n.kind === "paper"
          ? Math.min(19, 10 + n.weight * 1.5)
          : 8;
    out[n.id] = {
      ...n,
      x: Math.round(pt.x * 10) / 10,
      y: Math.round(pt.y * 10) / 10,
      radius: Math.round(radius * 10) / 10,
    };
  }
  return out;
}
