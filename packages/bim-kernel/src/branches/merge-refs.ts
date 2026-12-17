/**
 * A merge never leaves a record pointing at one the merge removes (#1402).
 *
 * Each side of a merge is valid on its own: the kernel refuses deleting a
 * level, host or system that something still stands on. A merge writes
 * records directly, so it must check the same thing across the two sides:
 *
 * - the incoming side removes a record that the receiving side's new or
 *   changed records still use (a branch deletes "Level 6" while the target
 *   drew walls on it): the removal conflicts, keyed on the removed record;
 * - the incoming side brings a record that uses one the receiving side
 *   removed since the base: that record conflicts.
 *
 * Shared by merges into Main, rebases and branch-to-branch merges (the same
 * three-way merge). Reads only the records either side changed and what
 * they reference; never a model scan.
 */
import type { BimElement, ElementId } from "../types";
import { asElementId } from "../types";
import { mergeElementName } from "./merge";
import type { ElementAt, MergeConflict, MergeWrite } from "./merge-types";

/** Ids a conflict names in its words before "and N more". */
const NAMED_IN_WORDS = 8;

function live(el: BimElement | null | undefined): el is BimElement {
  return el !== null && el !== undefined && !("deleted" in el && el.deleted === true);
}

function idAt(value: unknown, key: string): ElementId | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const v: unknown = Reflect.get(value, key);
  return typeof v === "string" && v !== "" ? asElementId(v) : null;
}

/**
 * What a record stands on: its host, type, system and level, and the level
 * its placement, anchor or partition names. Paper references (a markup's
 * sheet, a tag's view) are left out: the kernel keeps such a record and
 * reports it as orphaned (#1180), so a merge does the same.
 */
export function mergeReferencedIds(el: BimElement): ElementId[] {
  const out = new Set<ElementId>();
  const hostId = idAt(el, "hostId");
  if (hostId) out.add(hostId);
  const host: unknown = "host" in el ? Reflect.get(el, "host") : undefined;
  for (const key of ["segmentId", "elementId"]) {
    const id = idAt(host, key);
    if (id) out.add(id);
  }
  for (const key of ["levelId", "typeId", "systemId"]) {
    const id = idAt(el, key);
    if (id) out.add(id);
  }
  const placement: unknown = "placement" in el ? Reflect.get(el, "placement") : undefined;
  for (const key of ["levelId", "topLevelId"]) {
    const id = idAt(placement, key);
    if (id) out.add(id);
  }
  const anchor: unknown = "anchor" in el ? Reflect.get(el, "anchor") : undefined;
  const anchored = idAt(anchor, "levelId");
  if (anchored) out.add(anchored);
  // A partition names its level by id (or, on older records, by name: a name never matches a removed id).
  if (el.partition?.level) out.add(asElementId(el.partition.level));
  out.delete(el.id);
  return [...out];
}

function listed(ids: readonly ElementId[]): string {
  const shown = ids.slice(0, NAMED_IN_WORDS).join(", ");
  return ids.length > NAMED_IN_WORDS ? `${shown}, … and ${ids.length - NAMED_IN_WORDS} more` : shown;
}

export interface ReferenceCheckInput {
  readonly base: ElementAt;
  /** The receiving side now ("ours": Main, the branch being rebased onto, or the merge target). */
  readonly ours: ElementAt;
  /** Records the receiving side changed since the base. */
  readonly changedOnOurs: Iterable<ElementId>;
  /** What the merge would write. */
  readonly writes: readonly MergeWrite[];
  /** Ids that already conflict: not reported twice. */
  readonly alreadyConflicting?: ReadonlySet<ElementId>;
}

export interface ReferenceCheck {
  readonly conflicts: readonly MergeConflict[];
  /** Writes that must not land (the removal or the record that would dangle). */
  readonly blocked: ReadonlySet<ElementId>;
}

/** The dangling references a merge would leave, as conflicts, and the writes they block. */
export function danglingReferenceConflicts(input: ReferenceCheckInput): ReferenceCheck {
  const written = new Map<ElementId, BimElement | null>();
  for (const w of input.writes) written.set(w.elementId, w.record);
  const skip = input.alreadyConflicting ?? new Set<ElementId>();
  // Removed by this merge: live on ours, gone in the write.
  const removing = new Set<ElementId>();
  for (const [id, record] of written) if (!live(record) && live(input.ours(id))) removing.add(id);
  // Removed on ours since the base.
  const goneOnOurs = new Set<ElementId>();
  const oursChanged = [...input.changedOnOurs];
  for (const id of oursChanged) if (!live(input.ours(id)) && live(input.base(id))) goneOnOurs.add(id);
  if (removing.size === 0 && goneOnOurs.size === 0) return { conflicts: [], blocked: new Set() };

  const usersOf = new Map<ElementId, ElementId[]>();
  const use = (on: ElementId, by: ElementId) => {
    const list = usersOf.get(on);
    if (!list) usersOf.set(on, [by]);
    else if (!list.includes(by)) list.push(by);
  };
  const strandedWrites = new Map<ElementId, ElementId[]>();
  // Records ours keeps after the merge: its own changes the merge doesn't overwrite, and live writes.
  const kept = new Set<ElementId>();
  for (const id of oursChanged) if (!written.has(id) && live(input.ours(id))) kept.add(id);
  for (const id of kept) {
    for (const ref of mergeReferencedIds(input.ours(id)!)) if (removing.has(ref)) use(ref, id);
  }
  for (const [id, record] of written) {
    if (!live(record)) continue;
    for (const ref of mergeReferencedIds(record)) {
      if (removing.has(ref)) use(ref, id);
      else if (goneOnOurs.has(ref) && !live(written.get(ref) ?? null)) {
        const list = strandedWrites.get(id) ?? [];
        list.push(ref);
        strandedWrites.set(id, list);
      }
    }
  }
  const conflicts: MergeConflict[] = [];
  const blocked = new Set<ElementId>();
  for (const [removed, users] of usersOf) {
    if (skip.has(removed)) continue;
    const name = mergeElementName(input.ours(removed) ?? input.base(removed), removed);
    conflicts.push({
      elementId: removed,
      kind: "deleted_on_branch",
      words: `This merge removes ${name}, but ${users.length} element${users.length === 1 ? "" : "s"} kept on the receiving side still ${users.length === 1 ? "uses" : "use"} it (${listed(users)}). Keep ${name} (resolve ${removed} with "ours"), or move or remove ${users.length === 1 ? "that element" : "those elements"} first, then merge again.`,
      dependentIds: users,
    });
    blocked.add(removed);
  }
  for (const [id, refs] of strandedWrites) {
    if (skip.has(id) || blocked.has(id)) continue;
    const record = written.get(id) ?? null;
    const name = mergeElementName(record, id);
    const gone = refs.map((r) => mergeElementName(input.base(r), r));
    conflicts.push({
      elementId: id,
      kind: "deleted_on_main",
      words: `${name} uses ${gone.join(", ")}, which the receiving side removed since the base. Drop ${name} (resolve ${id} with "ours"), give it a value that uses what is still there ("custom"), or put ${gone.join(", ")} back, then merge again.`,
      dependentIds: refs,
    });
    blocked.add(id);
  }
  return { conflicts, blocked };
}
