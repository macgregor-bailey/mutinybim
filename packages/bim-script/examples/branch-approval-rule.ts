/**
 * The branch approval rule (#1402), like a protected-branch setting.
 *
 * Main always asks a person before an agent's change lands. On a model whose
 * owner hasn't turned per-step approval on (the default), an agent's ordinary
 * work on a branch lands without a card: edits of any size, deletes, merges
 * between branches and rebases; its preview says `lands_without_approval`.
 * Sign-offs and locks, library writes, file exports, `branches.proposeMerge`
 * and `branches.close` ask every time whatever the rule.
 *
 * Step "inspect" (the default) reports the rule. Step "set" is for the model's
 * owner, on Main: it previews setting the rule to `approvals`, a person
 * approves it, and it lands as one revision in Main's history. The model
 * server refuses it from anyone who doesn't manage the model, and on a branch.
 *
 * On Showcase (`npm run demo`), sheet G-708 step 8 explains it.
 *
 * Read-only start: npm run example -- branch-approval-rule
 */
import { defineScript, branches } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  notes: { publicNote: "Set whether agent work on this model's branches asks a person at each step." },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "inspect",
      choices: [
        { value: "inspect", label: "Report the branch approval rule" },
        { value: "set", label: "Set the rule (the model's owner, on Main)" },
      ],
    },
    approvals: {
      type: "choice", label: "Branches", default: "each_step",
      choices: [
        { value: "each_step", label: "Ask a person at each step" },
        { value: "none", label: "No per-step approval (the default)" },
      ],
    },
  },
  run(ctx, { step, approvals }) {
    const rule = approvals === "none" ? "none" : "each_step";
    if (step === "set") {
      branches.setApprovals(ctx, { approvals: rule });
      ctx.label(rule === "none" ? "Branches: no per-step approval" : "Branches: ask at each step");
      return;
    }
    const current = branches.approvals(ctx);
    ctx.report("Branch approval rule", {
      approvals: current,
      on: branches.current(ctx)?.name ?? "Main",
      meaning: current === "none"
        ? "Agent edits, merges between branches and rebases on a branch land without a per-step approval. Main always asks."
        : "Every agent result on a branch asks a person, as on Main.",
    });
  },
});
