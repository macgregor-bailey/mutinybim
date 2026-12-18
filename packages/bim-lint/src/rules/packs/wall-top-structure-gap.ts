// SPDX-License-Identifier: Apache-2.0
import {
  elementMarkText, lengthText, slabCutKinds, surfaceFaceKinds, surfaceFaceRow, unitSystemOf, wallHeadStations,
  type BimElement, type UnitSystem, type Vec2, type Wall, type WallHeadStation,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import type { Aabb } from "../../geometry/convex";
import { pointInPolygon } from "../../index-state";
import { convexHull2 } from "../../shapes";
import { clip, feet } from "../format";
import type { LintElementKind, RuleContext, RuleDef } from "../registry";
import { finePositiveLength } from "./junction-measurements";

export const WALL_TOP_STRUCTURE_GAP = "wall-top-structure-gap";

const MM_PER_IN = 25.4;
/** How far inside a wall face the beam test reads, so a beam edge flush with the face still counts. */
const FACE_NUDGE_MM = 1;

function reads(): readonly LintElementKind[] {
  const set = activePackSet();
  return set.memo("lint.wall-top-structure-gap.reads", () => {
    const faced = surfaceFaceKinds(set).filter((kind) => surfaceFaceRow(kind, set)?.role !== "ceiling");
    // Faced kinds supply the slabs and roofs over a wall; beams and tees hang between; cutters change slab material.
    return [...new Set(["level", "beam", ...faced, ...slabCutKinds()])] as LintElementKind[];
  });
}

function gapText(mm: number, units: UnitSystem): string {
  const rounded = lengthText(mm, units);
  return rounded === lengthText(0, units) ? finePositiveLength(mm, units) : rounded;
}

function markOf(el: BimElement): string {
  return elementMarkText(el).trim() || el.id;
}

function structureWords(el: BimElement): string {
  if (el.kind === "slab") return `slab ${markOf(el)}`;
  const row = surfaceFaceRow(el.kind);
  return `${(row?.label ?? el.kind).toLowerCase()} ${markOf(el)}`;
}

/**
 * A beam or precast tee over the station between the wall top and the
 * structure: the wall stands under the member, not short of the slab. Read
 * across the wall (axis and both faces) against each convex piece's plan hull,
 * so a tee's flange over its trough counts and a diagonal beam's box does not.
 */
function underMember(ctx: RuleContext, wall: Wall, station: WallHeadStation): boolean {
  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const ux = (wall.end.x - wall.start.x) / length;
  const uy = (wall.end.y - wall.start.y) / length;
  const c = { x: wall.start.x + ux * station.stationMm, y: wall.start.y + uy * station.stationMm };
  const side = Number.isFinite(wall.thickness) ? Math.max(0, wall.thickness / 2 - FACE_NUDGE_MM) : 0;
  const across: Vec2[] = [c, { x: c.x - uy * side, y: c.y + ux * side }, { x: c.x + uy * side, y: c.y - ux * side }];
  const low = station.wallTopMm;
  const high = station.structure.elevationMm;
  const box: Aabb = {
    min: { x: Math.min(...across.map((p) => p.x)), y: Math.min(...across.map((p) => p.y)), z: low },
    max: { x: Math.max(...across.map((p) => p.x)), y: Math.max(...across.map((p) => p.y)), z: high },
  };
  for (const body of ctx.bodiesNear(box)) {
    const member = body.elementId !== null ? ctx.model.elements[body.elementId]?.kind === "beam" : body.linkedKind === "beam";
    if (!member) continue;
    for (const piece of body.pieces()) {
      let zMin = Infinity;
      let zMax = -Infinity;
      for (const p of piece.points) {
        zMin = Math.min(zMin, p.z);
        zMax = Math.max(zMax, p.z);
      }
      if (zMin >= high || zMax <= low) continue;
      const hull = convexHull2(piece.points);
      if (hull.length >= 3 && across.some((p) => pointInPolygon(p.x, p.y, hull))) return true;
    }
  }
  return false;
}

/** An unbound wall top short of the structure over it. A top attached to a surface is wall-top-slab-clearance's and wall-junction-clearance's. */
export const wallTopStructureGapRule: RuleDef = {
  id: WALL_TOP_STRUCTURE_GAP,
  title: "A wall top stops short of the slab or flat roof over it",
  version: 1,
  pack: "coordination",
  severity: "warning",
  scope: "element",
  kinds: ["wall"],
  get reads() {
    return reads();
  },
  params: {
    min_gap_in: {
      type: "number", default: 0.5, unit: "in", min: 0, max: 12,
      description: "A gap up to this size between a wall top and the slab or roof over it is a fit-up allowance and is not reported.",
    },
    max_gap_in: {
      type: "number", default: 24, unit: "in", min: 1, max: 240,
      description: "A wall that stops more than this far under the slab or roof over it is taken as a deliberate low wall and is not reported.",
    },
  },
  run(ctx, wall) {
    if (wall.kind !== "wall") return;
    const minMm = Number(ctx.params.min_gap_in ?? 0.5) * MM_PER_IN;
    const maxMm = Number(ctx.params.max_gap_in ?? 24) * MM_PER_IN;
    if (!(maxMm > minMm)) return;
    let worst: WallHeadStation | null = null;
    for (const station of wallHeadStations(ctx.model, wall)) {
      if (!station.structureFlat || station.gapMm <= minMm || station.gapMm > maxMm) continue;
      if (worst && station.gapMm <= worst.gapMm) continue;
      if (underMember(ctx, wall, station)) continue;
      worst = station;
    }
    if (!worst) return;
    const units = unitSystemOf(ctx.model);
    const structure = worst.structure.element;
    const message = `Wall ${markOf(wall)} stops ${gapText(worst.gapMm, units)} short of the underside of ${structureWords(structure)} over it, ` +
      `${lengthText(worst.stationMm, units)} from its start. Attach its top to the structure above.`;
    ctx.emit({
      rule: WALL_TOP_STRUCTURE_GAP, severity: "warning", elementIds: [wall.id, structure.id], message: clip(message),
      at: { level: ctx.levelNameOf(wall), x_ft: feet(worst.point.x, 5), y_ft: feet(worst.point.y, 5), z_ft: feet(worst.wallTopMm, 5) },
    });
  },
};
