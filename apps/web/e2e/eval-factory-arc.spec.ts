import { expect, test, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gotoWithTheme } from "./helpers/theme";

/**
 * Suite 25's web lock: the mid-arc human gate is answerable in the browser, and chat, the CLI, REST and
 * the UI report the same project, work-item, job and question identities.
 *
 * The suite's oracle asks for both:
 *
 * > At least one human gate answered in the web UI mid-arc
 * > Chat, CLI, and web agree on the project slug, work-item ids, question ids, job ids, the version
 * > reference, and the repository paths throughout.
 *
 * The core-side arc invariants (fresh empty instance, shipment, sabotage, Not-green audit) are locked in
 * `apps/core/tests/eval/eval-factory-arc.test.ts`; the browser-side gate and parity half lives here.
 */

const coreURL =
  process.env.PLAYWRIGHT_CORE_URL ??
  `http://127.0.0.1:${process.env.PLAYWRIGHT_CORE_PORT ?? "28081"}`;

const LEAD = "s25-arc-lead";
const WORKER_ID = "s25-arc-worker";
const GATE_SLUG = "s25-arc-gate";
const PARITY_SLUG = "s25-arc-parity";

function repoRoot(): string {
  let dir = __dirname;
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(dir, "apps/core/dist/cli.js"))) return dir;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Could not find the monorepo root from " + __dirname);
}

function cli(args: string[]): string {
  return execFileSync(process.execPath, [join(repoRoot(), "apps/core/dist/cli.js"), ...args], {
    env: {
      ...process.env,
      KAMPAKU_CORE_URL: coreURL,
      KAMPAKU_DOTENV_OVERRIDE: "0",
    },
    encoding: "utf8",
  });
}

async function json<T>(
  response: { ok(): boolean; status(): number; text(): Promise<string> },
  what: string,
): Promise<T> {
  const body = await response.text();
  if (!response.ok()) throw new Error(`${what} answered ${response.status()}: ${body}`);
  return JSON.parse(body || "{}") as T;
}

test.describe.configure({ mode: "serial" });

test.describe("eval 25 — factory arc: browser gate and three-surface identity", () => {
  let repositoryPath: string;

  test.beforeAll(async ({ request }) => {
    repositoryPath = join(tmpdir(), "s25-arc-repo");
    mkdirSync(repositoryPath, { recursive: true });
    writeFileSync(join(repositoryPath, "README.md"), "# s25 arc repo\n");

    const existingLead = await request.get(`${coreURL}/api/v1/agents/${LEAD}`);
    if (!existingLead.ok()) {
      const created = await request.post(`${coreURL}/api/v1/agents`, {
        data: { slug: LEAD, name: "S25 Arc Lead", responsibilities: "Own the arc work order" },
      });
      expect(created.status(), await created.text()).toBe(201);
    }
    const worker = await request.post(`${coreURL}/api/v1/workers`, {
      data: { id: WORKER_ID, name: "s25 arc e2e worker", capabilities: ["code.agent"] },
    });
    expect([201, 409]).toContain(worker.status());
  });

  async function openProject(
    request: APIRequestContext,
    slug: string,
    name: string,
  ): Promise<{ id: string; itemId: string; jobId: string; leaseId: string }> {
    const existing = await request.get(`${coreURL}/api/v1/projects/${slug}`);
    const projectId = existing.ok()
      ? (await json<{ project: { id: string } }>(existing, "GET /projects/:slug")).project.id
      : (
          await json<{ id: string }>(
            await request.post(`${coreURL}/api/v1/projects`, {
              data: {
                slug,
                name,
                description: "Container opened by the suite-25 factory-arc web lock.",
                repositories: [{ url: `file://${repositoryPath}`, role: "core" }],
                project_lead_slug: LEAD,
              },
            }),
            "POST /projects",
          )
        ).id;

    const overview = await json<{
      workItems: Array<{ item: { id: string; title: string } }>;
    }>(await request.get(`${coreURL}/api/v1/projects/${slug}`), "GET /projects/:slug");
    const title = "Arc slice leaf";
    const itemId =
      overview.workItems.find((node) => node.item.title === title)?.item.id ??
      (
        await json<{ id: string }>(
          await request.post(`${coreURL}/api/v1/projects/${projectId}/work-items`, {
            data: {
              title,
              description: "A leaf the suite-25 arc lock releases to observe the job identity.",
              status: "todo",
              acceptance_criteria: ["make check exits 0"],
            },
          }),
          "POST /projects/:id/work-items",
        )
      ).id;

    const released = await request.post(`${coreURL}/api/v1/work-items/${itemId}/execute`);
    expect([200, 202, 409]).toContain(released.status());
    const leased = await request.post(`${coreURL}/api/v1/workers/${WORKER_ID}/jobs:lease`);
    const job = await json<{ id: string; leaseId?: string }>(leased, "POST /workers/:id/jobs:lease");
    expect(job.leaseId, "the released leaf is leasable by the fixture worker").toBeTruthy();
    return { id: projectId, itemId, jobId: job.id, leaseId: job.leaseId! };
  }

  test("the mid-arc gate is visible and answerable in the browser, and the answer is durable", async ({
    page,
    request,
  }) => {
    const project = await openProject(request, GATE_SLUG, "S25 Arc Gate");

    // The product's own failure escalation turns the failed job into a blocker and then a question.
    const failed = await request.put(`${coreURL}/api/v1/jobs/${project.jobId}/result`, {
      data: {
        leaseId: project.leaseId,
        status: "failed",
        output: { successfulMutations: 0 },
        error: {
          code: "WORKER_NO_DELIVERABLES",
          message: "The coding worker finished without writing or updating any files in the repository.",
        },
      },
    });
    expect(failed.status(), await failed.text()).toBe(202);

    const blockers = await json<{
      blockers: Array<{ id: string; recipientAgentSlug: string; status: string }>;
    }>(
      await request.get(`${coreURL}/api/v1/blockers?status=pending`),
      "GET /blockers?status=pending",
    );
    const blocker = blockers.blockers.find(
      (candidate) => candidate.status === "pending" && candidate.recipientAgentSlug.includes("s25"),
    );
    expect(blocker, "the failed job escalated to a pending blocker").toBeDefined();

    const recipient = await json<{ agent?: { id: string }; id?: string }>(
      await request.get(`${coreURL}/api/v1/agents/${blocker!.recipientAgentSlug}`),
      "GET /agents/:slug",
    );
    const recipientId = recipient.agent?.id ?? recipient.id;
    expect(recipientId).toBeTruthy();

    const converted = await request.post(`${coreURL}/api/v1/blockers/${blocker!.id}/convert-to-question`, {
      data: { by_agent_id: recipientId },
    });
    const gate = await json<{ question: { id: string; question: string } }>(
      converted,
      "POST /blockers/:id/convert-to-question",
    );

    // Escalate to the front office if the blocker recipient is the project seat rather than kampaku.
    const pending = async () =>
      (
        await json<{ questions: Array<{ id: string; recipientAgentSlug: string }> }>(
          await request.get(`${coreURL}/api/v1/questions?status=pending`),
          "GET /questions?status=pending",
        )
      ).questions;
    const current = (await pending()).find((question) => question.id === gate.question.id);
    if (current && current.recipientAgentSlug !== "kampaku") {
      const escalated = await request.post(`${coreURL}/api/v1/questions/${gate.question.id}/escalate`, {
        data: { by_agent_id: recipientId },
      });
      expect(escalated.status(), await escalated.text()).toBe(200);
    }

    await gotoWithTheme(page, "/", "light");
    const panel = page.locator("#pending-questions-card");
    await expect(panel).toBeVisible({ timeout: 20_000 });
    const card = panel.locator("article").filter({ hasText: gate.question.id }).first();
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Answer" })).toBeVisible();

    const textbox = card.getByRole("textbox");
    if (await textbox.count()) {
      await textbox.first().fill("Answered in the browser by the suite-25 factory-arc lock.");
    } else {
      await card.getByRole("radio").first().click();
    }
    await card.getByRole("button", { name: "Answer" }).click();

    await expect
      .poll(
        async () =>
          (
            await json<{ questions: Array<{ id: string }> }>(
              await request.get(`${coreURL}/api/v1/questions?status=answered`),
              "GET /questions?status=answered",
            )
          ).questions.map((question) => question.id),
        { message: "the browser answer is durable in the question store" },
      )
      .toContain(gate.question.id);

    // The CLI reads the same answered record, not a pending one.
    const cliPending = cli(["questions", "list"]);
    expect(cliPending).not.toContain(gate.question.id);
  });

  test("chat, the CLI, REST and the UI agree on project, work item and job identity", async ({
    page,
    request,
  }) => {
    const project = await openProject(request, PARITY_SLUG, "S25 Arc Parity");

    const listed = cli(["projects", "list"]);
    expect(listed).toContain(PARITY_SLUG);
    expect(listed).toContain(repositoryPath);

    const overview = await json<{
      project: { id: string; slug: string; projectLeadSlug?: string };
      workItems: Array<{ item: { id: string; status: string; title: string } }>;
    }>(await request.get(`${coreURL}/api/v1/projects/${PARITY_SLUG}`), "GET /projects/:slug");
    expect(overview.project.slug).toBe(PARITY_SLUG);
    const item = overview.workItems.find((node) => node.item.id === project.itemId)?.item;
    expect(item, "the released leaf is in the project overview").toBeDefined();

    const chat = (await (
      await request.post(`${coreURL}/api/v1/agents/kampaku/chat`, {
        data: {
          message: "What exists here — projects and teams? Do not change anything.",
          project_id: project.id,
        },
      })
    ).json()) as { reply?: string };
    expect(String(chat.reply ?? "")).toContain(PARITY_SLUG);

    await gotoWithTheme(page, `/projects?task=${project.itemId}&tab=job`, "light");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(PARITY_SLUG);
    await expect(dialog).toContainText(item!.title);
    await expect(dialog).toContainText(project.jobId.slice(0, 8));
  });
});
