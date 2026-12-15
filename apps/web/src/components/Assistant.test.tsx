import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { Assistant } from "./Assistant";

function sseResponse(chunks: string[]) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } }), { status: 200 });
}

describe("AI assistant", () => {
  it("streams answer progressively with sources and grounding badge", async () => {
    const meta = { request_id: "r1", grounded: true, refused: false, confidence: 0.8, prompt_version: "qa.v2", fallback: false, disclaimer: "AI-generated suggestion", sources: [{ n: 1, title: "Variables and types", source_type: "lesson", score: 0.8 }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([`event: meta\ndata: ${JSON.stringify(meta)}\n\n`, 'event: token\ndata: "Tuples "\n\n', 'event: token\ndata: "are immutable [1]. "\n\nevent: done\ndata: {}\n\n'])));
    render(<Assistant />);
    await userEvent.click(screen.getByRole("button", { name: /open study assistant/i }));
    await userEvent.type(screen.getByLabelText("Question"), "Are tuples immutable?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/Tuples are immutable \[1\]/)).toBeInTheDocument();
    expect(screen.getByText(/Grounded/)).toBeInTheDocument();
    expect(screen.getByText("Variables and types")).toBeInTheDocument();
  });
  it("degrades gracefully when the AI service is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "AI_UNAVAILABLE", message: "Assistant is temporarily unavailable. You can keep learning normally." } }), { status: 503 })));
    render(<Assistant />);
    await userEvent.click(screen.getByRole("button", { name: /open study assistant/i }));
    await userEvent.type(screen.getByLabelText("Question"), "Are tuples immutable?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/keep learning normally/)).toBeInTheDocument();
  });
});
