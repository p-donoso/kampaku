import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInitialChatCompletion,
  InitialResponseTimeoutError,
} from "../src/executor/openai-compatible-chat.js";

describe("createInitialChatCompletion", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries timed-out initial responses up to maxAttempts", async () => {
    const create = vi.fn().mockRejectedValue(new InitialResponseTimeoutError(1_000, 1));

    await expect(
      createInitialChatCompletion(
        { chat: { completions: { create } } },
        { model: "auto", messages: [] },
        {
          timeoutMs: 1_000,
          maxAttempts: 3,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toBeInstanceOf(InitialResponseTimeoutError);

    expect(create).toHaveBeenCalledTimes(3);
  });

  it("retries an initial response without an assistant message", async () => {
    const create = vi.fn().mockResolvedValueOnce({ error: { message: "unavailable" } })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant" } }] });
    const response = await createInitialChatCompletion(
      { chat: { completions: { create } } }, { model: "auto", messages: [] },
      { timeoutMs: 5_000, maxAttempts: 2, retryDelayMs: 0 },
    );
    expect(response).toMatchObject({ choices: [{ message: { role: "assistant" } }] });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("reports a missing assistant message when attempts are exhausted", async () => {
    const create = vi.fn().mockResolvedValue({ choices: [] });
    await expect(createInitialChatCompletion(
      { chat: { completions: { create } } }, { model: "auto", messages: [] },
      { timeoutMs: 5_000, maxAttempts: 1 },
    )).rejects.toThrow(/no assistant message/i);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("reports an in-band upstream status without exposing its message", async () => {
    const create = vi.fn().mockResolvedValue({ error: { status: 502, message: "private upstream detail" } });
    const request = createInitialChatCompletion(
      { chat: { completions: { create } } }, { model: "auto", messages: [] },
      { timeoutMs: 5_000, maxAttempts: 1 },
    );
    await expect(request).rejects.toThrow(/error response.*502/i);
    await expect(request).rejects.not.toThrow(/private upstream detail/);
  });

  it("returns on the first successful response", async () => {
    const create = vi.fn().mockResolvedValue({ choices: [{ message: { role: "assistant" } }] });

    const response = await createInitialChatCompletion(
      { chat: { completions: { create } } },
      { model: "auto", messages: [] },
      {
        timeoutMs: 5_000,
        maxAttempts: 3,
      },
    );

    expect(response).toMatchObject({ choices: [{ message: { role: "assistant" } }] });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
