// The credential seam the host reads through, set the way an app sets it once at start-up (`setLwsAuth`). Each leg answers as the test says.
import { NotSignedInError, setLwsAuth } from "@kaigilb/gilbplatformcode-lws-session-bridge";

export interface Legs {
  /** The sender-constrained read leg. `"throw"` is a leg that could not even start (a failed proof). */
  dpop?: "ok" | "throw";
  /** The bearer leg. `"notsigned"` is no sign-in at all. */
  bearer?: "ok" | "throw" | "notsigned";
}

export function setAuth(legs: Legs = {}): void {
  setLwsAuth({
    async bearerHeaderFor() {
      if (legs.bearer === "throw") throw new Error("bearer mint failed");
      if (legs.bearer === "notsigned") throw new NotSignedInError();
      return { authorization: "Bearer t" };
    },
    async dpopReadAuth() {
      if (legs.dpop === "throw") throw new Error("dpop mint failed");
      return { authorization: "DPoP t", dpop: "p" };
    },
    async dpopWriteAuth() {
      return { authorization: "DPoP t", dpop: "p" };
    },
    invalidateDpop() {},
    tokenManager: {
      async getSession() {
        throw new NotSignedInError();
      },
      invalidate() {},
    },
  });
}
