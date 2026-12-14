import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LiveRoot, type SignedIn } from "./LiveRoot";

const signedIn: SignedIn = { vaults: [] };
function mount(ready: Promise<unknown>, readSignIn: () => Promise<SignedIn>, path = "/") {
  return render(
    <LiveRoot
      ready={ready}
      path={path}
      licencesPath="/licences"
      licences={<p data-testid="licences">licences</p>}
      readSignIn={readSignIn}
      signOut={vi.fn()}
      renderSignIn={() => <p data-testid="card">sign in</p>}
      renderVaults={() => <p data-testid="vaults">vaults</p>}
    />,
  );
}

describe("LiveRoot", () => {
  it("shows the checking line, not the card, while ready is pending", () => {
    mount(new Promise(() => {}), () => Promise.resolve(signedIn));
    expect(screen.getByTestId("signin-checking").textContent).toBe("Checking your sign-in…");
    expect(screen.queryByTestId("card")).toBeNull();
  });
  it("shows the vaults when a stored session is restored", async () => {
    mount(Promise.resolve({ any: "session" }), () => Promise.resolve(signedIn));
    await waitFor(() => expect(screen.getByTestId("vaults")).toBeTruthy());
    expect(screen.queryByTestId("card")).toBeNull();
  });
  it("shows the card when nothing is stored", async () => {
    mount(Promise.resolve(null), () => Promise.resolve(signedIn));
    await waitFor(() => expect(screen.getByTestId("card")).toBeTruthy());
    expect(screen.queryByTestId("vaults")).toBeNull();
  });
  it("shows the card, with no error line, when the restore rejects", async () => {
    mount(Promise.reject(new Error("no usable session")), () => Promise.resolve(signedIn));
    await waitFor(() => expect(screen.getByTestId("card")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows the card and the error line when the session is restored but the vault read fails", async () => {
    mount(Promise.resolve({ any: "session" }), () => Promise.reject(new Error("vault list failed")));
    await waitFor(() => expect(screen.getByTestId("card")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toBe("vault list failed");
  });
  it("shows the licences page at /licences, with no checking line and no card", () => {
    mount(new Promise(() => {}), () => Promise.resolve(signedIn), "/licences");
    expect(screen.getByTestId("licences")).toBeTruthy();
    expect(screen.queryByTestId("signin-checking")).toBeNull();
    expect(screen.queryByTestId("card")).toBeNull();
  });
  it("shows the licences page at /licences/ and when nothing is stored", async () => {
    mount(Promise.resolve(null), () => Promise.resolve(signedIn), "/licences/");
    expect(screen.getByTestId("licences")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("card")).toBeNull());
  });
});
