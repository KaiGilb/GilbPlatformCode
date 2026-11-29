// Client 0.4.2: the reason codes the bridge (0.5.0) gives when it refuses a ship or a signing, and the `release` verdict of the requests answer.
import { describe, expect, it } from "vitest";
import { RELEASE_REASONS, releaseReasonOf, releaseStateOf } from "./client";

describe("releaseReasonOf", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — a refused approval carries one of the five codes; anything else is no code
  it.each(RELEASE_REASONS)("reads %s from a refusal body", (c) => {
    expect(releaseReasonOf({ error: "This page may not approve a ship.", code: c })).toBe(c);
  });
  it.each([null, undefined, 5, "x", [], {}, { code: 5 }, { code: "nope" }, { code: "RELAY-UNPROVEN" }, { code: null }])("reads no code from %j", (v) => {
    expect(releaseReasonOf(v)).toBeNull();
  });
  it("lists exactly the five codes the bridge sends", () => {
    expect([...RELEASE_REASONS]).toEqual(["relay-unproven", "relay-repair-needed", "not-key-holder", "not-owner", "origin"]);
  });
});

describe("releaseStateOf", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — the requests answer says whether this pairing may approve; a bridge before 0.5.0 says nothing
  it("reads ok:true and each reason", () => {
    expect(releaseStateOf({ requests: [], release: { ok: true } })).toEqual({ ok: true });
    for (const r of RELEASE_REASONS) expect(releaseStateOf({ release: { ok: false, reason: r } })).toEqual({ ok: false, reason: r });
  });
  it("is null when the bridge sends no verdict (bridge before 0.5.0) or a malformed one", () => {
    for (const v of [null, undefined, {}, { requests: [] }, { release: null }, { release: "yes" }, { release: {} }, { release: { ok: "true" } }, 7]) expect(releaseStateOf(v)).toBeNull();
  });
  it("a refusal with an unknown or missing reason is read as unproven, never as ok", () => {
    expect(releaseStateOf({ release: { ok: false } })).toEqual({ ok: false, reason: "relay-unproven" });
    expect(releaseStateOf({ release: { ok: false, reason: "whatever" } })).toEqual({ ok: false, reason: "relay-unproven" });
    expect(releaseStateOf({ release: { ok: false, reason: 4 } })).toEqual({ ok: false, reason: "relay-unproven" });
  });
  it("reads `asked` only on relay-repair-needed", () => {
    expect(releaseStateOf({ release: { ok: false, reason: "relay-repair-needed", asked: true } })).toEqual({ ok: false, reason: "relay-repair-needed", asked: true });
    expect(releaseStateOf({ release: { ok: false, reason: "relay-repair-needed", asked: "yes" } })).toEqual({ ok: false, reason: "relay-repair-needed" });
    expect(releaseStateOf({ release: { ok: false, reason: "origin", asked: true } })).toEqual({ ok: false, reason: "origin" });
  });
  it("ok:true ignores any reason that comes with it", () => {
    expect(releaseStateOf({ release: { ok: true, reason: "origin" } })).toEqual({ ok: true });
  });
});
