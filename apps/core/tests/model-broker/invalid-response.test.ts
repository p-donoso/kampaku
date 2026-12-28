import { afterEach, expect, it, vi } from "vitest";
import { createModelBroker } from "../../src/model-broker/client.js";

const create = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));

const messages = [{ role: "user" as const, content: "hello" }];
const tool = { type: "function" as const, function: { name: "report", parameters: { type: "object" } } };
const routes = [
  ["chat", (broker: ReturnType<typeof createModelBroker>) => broker.chat(messages)],
  ["complete", (broker: ReturnType<typeof createModelBroker>) => broker.complete(messages)],
  ["chatWithTools", (broker: ReturnType<typeof createModelBroker>) => broker.chatWithTools(messages, [tool])],
] as const;

afterEach(() => create.mockReset());

it.each(routes)("retries an empty completion on %s within the configured budget", async (_name, call) => {
  create.mockResolvedValueOnce({ error: { message: "upstream unavailable" } })
    .mockResolvedValueOnce({ model: "test", choices: [{ message: { content: "ok" } }] });
  const broker = createModelBroker({ baseUrl: "http://localhost:9999/v1", model: "test", initialRetries: 1 });
  await expect(call(broker)).resolves.toBeDefined();
  expect(create).toHaveBeenCalledTimes(2);
});

it("reports a missing assistant message when retries are disabled", async () => {
  create.mockResolvedValue({ choices: [] });
  const broker = createModelBroker({ baseUrl: "http://localhost:9999/v1", model: "test", initialRetries: 0 });
  await expect(broker.chat(messages)).rejects.toThrow(/no assistant message/i);
  expect(create).toHaveBeenCalledTimes(1);
});

it("distinguishes an in-band upstream error from an empty completion", async () => {
  create.mockResolvedValue({ error: { status: 502, message: "private upstream detail" } });
  const broker = createModelBroker({ baseUrl: "http://localhost:9999/v1", model: "test", initialRetries: 0 });
  await expect(broker.chat(messages)).rejects.toThrow(/error response.*502/i);
  await expect(broker.chat(messages)).rejects.not.toThrow(/private upstream detail/);
});
