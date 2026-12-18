/**
 * @jest-environment node
 *
 * A branch started from another branch (#1339) is a branch: it is listed for
 * a signed-in caller whose host checks rights per copy (the lineage path),
 * with its parent branch, so a script and the core tools can name it by name,
 * id or `<model>~<id>`. Before this, that path only listed copies of the
 * first copy, so a branch of a branch was saved but never listed.
 *
 * An older peer that reads no lineages still doesn't see copies of copies
 * (`lineagesForPeer`), and a copy the caller can't read stays unlisted.
 */
import type { BranchRef } from "@permitzip/bim-kernel";
import { BranchService, InMemoryBranchRegistry, type PrincipalLineage } from "../src";
import type { HistoryReader } from "../src/branches/history";

const history: HistoryReader = { headRevision: async () => 7, elementsAt: async () => ({}), changesBetween: async () => [] };
const caller = (readable: (id: string) => boolean): PrincipalLineage => {
  const rightsOf = (chain: readonly { readonly lineage: { readonly id: string } }[]) =>
    new Map(chain.filter((r) => readable(r.lineage.id)).map((r) => [r.lineage.id, new Set(["read", "edit"] as const)]));
  return { lineageId: "main", rights: new Map(), rightsOf: rightsOf as PrincipalLineage["rightsOf"] };
};

async function unifiedSet() {
  const registry = new InMemoryBranchRegistry();
  const unified = await registry.create({ baseModelId: "site-1", name: "Unified set", baseRevision: 3, createdBy: "u-avery" });
  const plumbing = await registry.createChild({ parent: unified, name: "Plumbing", baseRevision: 5, createdBy: "u-avery" });
  const service = new BranchService({ modelId: "site-1", registry, history });
  return { registry, unified, plumbing, service };
}

const listOf = async (service: BranchService, lineage?: PrincipalLineage): Promise<readonly BranchRef[]> => {
  const answer = await service.handle({ type: "branch_list", requestId: "l1" }, { actorId: "u-avery", canWrite: true, ...(lineage ? { lineage } : {}) });
  if (answer.type !== "branches") throw new Error(JSON.stringify(answer));
  return answer.branches;
};

describe("a branch of a branch is listed and addressable", () => {
  it("lists the child branch with its parent for a caller with per-copy rights", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    const listed = await listOf(service, caller(() => true));
    expect(listed.map((b) => b.name).sort()).toEqual(["Plumbing", "Unified set"]);
    expect(listed.find((b) => b.branchId === plumbing.branchId)).toMatchObject({
      modelId: `site-1~${plumbing.branchId}`, name: "Plumbing", parentBranchId: unified.branchId, baseRevision: 5, state: "open",
    });
    expect(listed.find((b) => b.branchId === unified.branchId)?.parentBranchId).toBeUndefined();
  });

  it("lists it the same way without per-copy rights (the control)", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    expect((await listOf(service)).find((b) => b.branchId === plumbing.branchId)).toMatchObject({ parentBranchId: unified.branchId });
  });

  it("keeps a child branch the caller can't read out of the list", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    const listed = await listOf(service, caller((id) => id !== plumbing.branchId));
    expect(listed.map((b) => b.branchId)).toEqual([unified.branchId]);
  });
});
