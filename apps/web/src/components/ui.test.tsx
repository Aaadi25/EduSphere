import { render, screen } from "@testing-library/react";
import { ProgressRing, ErrorState, Badge, money } from "./ui";
import { ApiError } from "@/lib/api";
import { fmt } from "./Timer";
import { parseSSE } from "@/lib/sse";

describe("ui components", () => {
  it("progress ring exposes accessible value and clamps", () => {
    render(<ProgressRing value={140} label="Course progress" />);
    const bar = screen.getByRole("progressbar", { name: "Course progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
  });
  it("error state shows safe message, code and request id (no stack)", () => {
    render(<ErrorState error={new ApiError(403, "LESSON_LOCKED", "Lesson is locked", "req-123")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Lesson is locked");
    expect(screen.getByText(/LESSON_LOCKED/)).toHaveTextContent("req-123");
  });
  it("badge and money helpers", () => {
    render(<Badge tone="green">valid</Badge>);
    expect(screen.getByText("valid")).toBeInTheDocument();
    expect(money(0)).toBe("Free");
    expect(money(49900)).toBe("₹499");
  });
  it("timer formatting never goes negative", () => {
    expect(fmt(125000)).toBe("02:05");
    expect(fmt(-5000)).toBe("00:00");
  });
  it("parses SSE chunks across boundaries", () => {
    const a = parseSSE('event: meta\ndata: {"x":1}\n\nevent: token\ndata: "He');
    expect(a.events).toEqual([{ event: "meta", data: '{"x":1}' }]);
    const b = parseSSE(a.rest + 'llo "\n\n');
    expect(b.events).toEqual([{ event: "token", data: '"Hello "' }]);
  });
});
