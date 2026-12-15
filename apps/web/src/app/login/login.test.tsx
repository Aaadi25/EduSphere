import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
const login = vi.fn();
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ login }) }));
import LoginPage from "./page";

describe("login page", () => {
  beforeEach(() => { login.mockReset(); push.mockReset(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true })); });
  it("shows validation errors and does not call the API on invalid input", async () => {
    render(<LoginPage />);
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByText("Enter a valid email")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
  it("demo button fills credentials and logs in", async () => {
    login.mockResolvedValue({ role: "learner" });
    render(<LoginPage />);
    await userEvent.click(screen.getByRole("button", { name: "learner" }));
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(login).toHaveBeenCalledWith("learner@edusphere.dev", "Demo@1234");
    expect(push).toHaveBeenCalledWith("/dashboard");
  });
  it("shows a safe error when credentials are wrong", async () => {
    const { ApiError } = await import("@/lib/api");
    login.mockRejectedValue(new ApiError(401, "BAD_CREDENTIALS", "Invalid email or password"));
    render(<LoginPage />);
    await userEvent.type(screen.getByLabelText("Email"), "x@y.dev");
    await userEvent.type(screen.getByLabelText("Password"), "nope");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });
});
