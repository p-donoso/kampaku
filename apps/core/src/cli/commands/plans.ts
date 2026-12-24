import type { Command } from "commander";
import { readFileSync } from "node:fs";
import { createAppContext, createCoreClient } from "../context.js";
import { CoreClientError } from "../../client/core-client.js";
import { red, green } from "../ansi.js";

export function registerPlansCommand(program: Command) {
  const plans = program.command("plans").description("Manage persisted plan approvals");
  plans.command("validate")
    .description("Validate a plan against the objective's requirements before approval (suite 24)")
    .requiredOption("--plan <file>", "JSON plan document (work_items, vertical_slices, scope_decisions)")
    .option("--requirements <file>", "JSON requirement records: [{ id, description, critical? }]")
    .option("--objective <text>", "Objective text to normalize into requirement records when no file is given")
    .action(async (options: { plan: string; requirements?: string; objective?: string }) => {
      const plan = JSON.parse(readFileSync(options.plan, "utf8")) as unknown;
      const requirements = options.requirements
        ? JSON.parse(readFileSync(options.requirements, "utf8")) as Array<{ id: string; description: string; critical?: boolean }>
        : undefined;
      try {
        const result = await createCoreClient(createAppContext().config).validatePlan({
          plan,
          ...(requirements ? { requirements } : {}),
          ...(options.objective ? { objective: options.objective } : {}),
        });
        console.log(green("Plan assurance passed."));
        console.log(JSON.stringify(result, null, 2));
      } catch (error) {
        if (error instanceof CoreClientError) {
          let detail = error.body ?? error.message;
          try {
            const parsed = JSON.parse(error.body ?? "") as { issues?: Array<{ code?: string; requirementId?: string; message?: string }> };
            if (Array.isArray(parsed.issues)) {
              detail = parsed.issues.map((issue) => `${issue.code}${issue.requirementId ? ` (${issue.requirementId})` : ""}: ${issue.message ?? ""}`).join("\n");
            }
          } catch {
            // Keep the server's body as the sentence.
          }
          console.error(red(detail));
          process.exit(1);
        }
        throw error;
      }
    });
  plans.command("approve").argument("<project-slug>").requiredOption("--agent <slug>").requiredOption("--reference <reference>").requiredOption("--fingerprint <fingerprint>").requiredOption("--content-hash <hash>").option("--expires-at <iso>").action(async (projectSlug, options) => {
    try { await createCoreClient(createAppContext().config).approvePlan({ agent_slug: options.agent, project_slug: projectSlug, approval_reference: options.reference, plan_fingerprint: options.fingerprint, plan_content_hash: options.contentHash, expires_at: options.expiresAt }); console.log(green("Plan approval persisted.")); } catch (error) { if (error instanceof CoreClientError) { console.error(red(error.message)); process.exit(1); } throw error; }
  });
  plans.command("revoke").argument("<project-slug>").requiredOption("--agent <slug>").requiredOption("--reference <reference>").requiredOption("--fingerprint <fingerprint>").requiredOption("--content-hash <hash>").action(async (projectSlug, options) => {
    try { await createCoreClient(createAppContext().config).revokePlanApproval({ agent_slug: options.agent, project_slug: projectSlug, approval_reference: options.reference, plan_fingerprint: options.fingerprint, plan_content_hash: options.contentHash }); console.log(green("Plan approval revoked.")); } catch (error) { if (error instanceof CoreClientError) { console.error(red(error.message)); process.exit(1); } throw error; }
  });
  plans.command("reporting-status").argument("<work-item-id>").requiredOption("--agent <slug>").option("--project <id>").option("--require-wiki-sync").action(async (workItemId, options) => {
    try {
      const status = await createCoreClient(createAppContext().config).getReportingStatus(workItemId, options.agent, options.project, options.requireWikiSync === true);
      console.log(JSON.stringify(status, null, 2));
    } catch (error) { if (error instanceof CoreClientError) { console.error(red(error.message)); process.exit(1); } throw error; }
  });
}
