// @vitest-environment node
// ResearchHandOff release A: the brief check. Pure functions: nothing here touches the network or the disk.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as connector from "../connector/gilb-connector.mjs";

const { parseBriefArgs, briefText, BriefCopyGuard, BRIEF_LIMITS, BRIEF_FULL_TEXT, BRIEF_COPY_MAX_HASHES, RESEARCH_TOOL_NAME } = connector;

const ok = (brief) => {
  const r = parseBriefArgs(brief);
  if (!("brief" in r)) throw new Error(`test brief refused by the shape check: ${r.error}`);
  return r.brief;
};
const good = (question, extra = {}) => ({ question, purpose: "To plan the next step.", ...extra });
const REFUSAL = (rule, words) =>
  `The brief was refused (${rule}): "${words}". Write it again in general words of your own: no text copied from a record, no address, no id and no number from a vault.`;

describe("Brief.Constants", () => {
  it("exports the agreed names and limits", () => {
    expect(RESEARCH_TOOL_NAME).toBe("ask_agent_research");
    expect(BRIEF_LIMITS).toEqual({ question: 300, purpose: 200, items: 3, item: 100 });
    expect(BRIEF_COPY_MAX_HASHES).toBe(500_000);
    expect(BRIEF_FULL_TEXT).toBe("Restart the connector to search again.");
  });
});

describe("Brief.Shape", () => {
  const P = { question: "What is X?", purpose: "To know X." };
  const err = (args) => {
    const r = parseBriefArgs(args);
    if (!("error" in r)) throw new Error("expected an error");
    return r.error;
  };
  it("refuses a non-object", () => {
    for (const v of [undefined, null, "text", 5, true]) expect(err(v)).toBe("The brief must be an object.");
  });
  it("refuses an array", () => expect(err([P])).toBe("The brief must be an object."));
  it("refuses an extra field", () => expect(err({ ...P, vault: "x" })).toBe("The brief has only question, purpose, mustHave and mustAvoid."));
  it("refuses a missing question", () => expect(err({ purpose: "To know X." })).toBe("question must be text."));
  it("refuses a blank question", () => expect(err({ ...P, question: "   " })).toBe("question must be text."));
  it("refuses a non-string question", () => expect(err({ ...P, question: 5 })).toBe("question must be text."));
  it("refuses a missing purpose", () => expect(err({ question: "What is X?" })).toBe("purpose must be text."));
  it("question: 301 refused, 300 passes", () => {
    expect(err({ ...P, question: "a".repeat(301) })).toBe("question may have at most 300 characters.");
    expect(parseBriefArgs({ ...P, question: "a".repeat(300) })).toEqual({ brief: { question: "a".repeat(300), purpose: "To know X." } });
  });
  it("purpose: 201 refused, 200 passes", () => {
    expect(err({ ...P, purpose: "a".repeat(201) })).toBe("purpose may have at most 200 characters.");
    expect("brief" in parseBriefArgs({ ...P, purpose: "a".repeat(200) })).toBe(true);
  });
  it("refuses a newline in question", () => expect(err({ ...P, question: "one\ntwo" })).toBe("question must be one line, without control or invisible characters."));
  it("refuses a zero-width space in purpose", () => expect(err({ ...P, purpose: "one\u{200B}two" })).toBe("purpose must be one line, without control or invisible characters."));
  it("refuses line and paragraph separators", () => {
    expect(err({ ...P, question: "a\u{2028}b" })).toBe("question must be one line, without control or invisible characters.");
    expect(err({ ...P, question: "a\u{2029}b" })).toBe("question must be one line, without control or invisible characters.");
  });
  it("mustHave with 4 items is refused", () => expect(err({ ...P, mustHave: ["a", "b", "c", "d"] })).toBe("mustHave must be a list of at most 3 items."));
  it("mustAvoid that is not an array is refused", () => expect(err({ ...P, mustAvoid: "a" })).toBe("mustAvoid must be a list of at most 3 items."));
  it("an item of 101 chars is refused, 100 passes", () => {
    expect(err({ ...P, mustHave: ["a".repeat(101)] })).toBe("mustHave may have at most 100 characters.");
    expect(err({ ...P, mustAvoid: ["a".repeat(101)] })).toBe("mustAvoid may have at most 100 characters.");
    expect("brief" in parseBriefArgs({ ...P, mustHave: ["a".repeat(100)] })).toBe(true);
  });
  it("a blank or non-string item is refused as text", () => {
    expect(err({ ...P, mustHave: [" "] })).toBe("mustHave must be text.");
    expect(err({ ...P, mustAvoid: [3] })).toBe("mustAvoid must be text.");
  });
  it("an item with a control character is refused", () => expect(err({ ...P, mustAvoid: ["a\tb"] })).toBe("mustAvoid must be one line, without control or invisible characters."));
  it("checks run in order: question before purpose before lists", () => {
    expect(err({ question: "", purpose: "", mustHave: "x" })).toBe("question must be text.");
    expect(err({ question: "q", purpose: "", mustHave: "x" })).toBe("purpose must be text.");
    expect(err({ question: "q", purpose: "p", mustHave: "x", mustAvoid: "y" })).toBe("mustHave must be a list of at most 3 items.");
  });
  it("an empty list passes and is left out of the brief", () => {
    const r = parseBriefArgs({ ...P, mustHave: [], mustAvoid: [] });
    expect(r).toEqual({ brief: { question: "What is X?", purpose: "To know X." } });
    expect("mustHave" in r.brief).toBe(false);
    expect("mustAvoid" in r.brief).toBe(false);
  });
  it("values are trimmed", () => {
    expect(parseBriefArgs({ question: "  q  ", purpose: " p ", mustHave: [" a "], mustAvoid: [" b "] })).toEqual({
      brief: { question: "q", purpose: "p", mustHave: ["a"], mustAvoid: ["b"] },
    });
  });
  it("briefText joins question, purpose, mustHave, mustAvoid with newlines", () => {
    expect(briefText({ question: "q", purpose: "p", mustHave: ["a", "b"], mustAvoid: ["c"] })).toBe("q\np\na\nb\nc");
    expect(briefText({ question: "q", purpose: "p" })).toBe("q\np");
  });
});

describe("Brief", () => {
  const ANSWER = "The pump station P-101 runs at night only.";
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  const refused = (g, brief, rule, words) => {
    const v = g.check(ok(brief));
    expect(v.ok).toBe(false);
    expect(v.rule).toBe(rule);
    if (words !== undefined) expect(v.words).toBe(words);
    expect(v.message).toBe(REFUSAL(rule, v.words));
    return v;
  };

  it("refuses six words from a remembered answer, in other case and punctuation", () => {
    refused(guardWith(ANSWER), good("Why does the PUMP station p 101 runs at odd times?"), "copied", "the pump station p 101 runs");
  });
  it("refuses six copied words found in mustHave", () => {
    refused(guardWith(ANSWER), good("What is this?", { mustHave: ["pump station, P-101: runs at night"] }), "copied");
  });
  it("refuses six copied words found in purpose", () => {
    refused(guardWith(ANSWER), { question: "What is this?", purpose: "Because the pump station P-101 runs at night" }, "copied");
  });
  it("refuses an email", () => refused(new BriefCopyGuard(), good("Who is anna.berg@example.com at that firm?"), "email", "anna.berg@example.com"));
  it("refuses an email in mustAvoid", () => refused(new BriefCopyGuard(), good("Who?", { mustAvoid: ["a@b.co"] }), "email", "a@b.co"));
  it("refuses an IRI", () => refused(new BriefCopyGuard(), good("What is https://kaizen.gilb.com/base/e/06h3tkram9yd70wvax9h6ymk44 about?"), "web-address"));
  it("refuses any scheme://", () => refused(new BriefCopyGuard(), good("Look at ftp://x.y"), "web-address"));
  it("refuses a host with a path", () => refused(new BriefCopyGuard(), good("What is kaizen.gilb.com/base/e/x?"), "web-address"));
  it("refuses www.", () => refused(new BriefCopyGuard(), good("What is www.example.org?"), "web-address"));
  it("refuses urn:", () => refused(new BriefCopyGuard(), good("What is urn:uuid:1234?"), "web-address"));
  it("refuses did:", () => refused(new BriefCopyGuard(), good("What is did:web:example?"), "web-address"));
  it("refuses 7 digits", () => refused(new BriefCopyGuard(), good("What is account 4512345?"), "digits"));
  it("6 digits are not refused as digits", () => {
    expect(new BriefCopyGuard().check(ok(good("What is 451234 in hex?")))).toEqual({ ok: true });
  });
  it("refuses a 44-char base64 token", () => {
    const tok = "dGhpcyBpcyBhIHNlY3JldCB0b2tlbiBmb3IgdGVzdA==";
    expect(tok.length).toBe(44);
    refused(new BriefCopyGuard(), good(`What is ${tok} ?`), "long-word", tok);
  });
  it("a token of exactly 30 chars is not a long word, 31 is", () => {
    expect(new BriefCopyGuard().check(ok(good("x " + "a".repeat(30))))).toEqual({ ok: true });
    refused(new BriefCopyGuard(), good("x " + "a".repeat(31)), "long-word");
  });
  it("refuses a 4-digit number that stood in a remembered answer", () => {
    refused(guardWith("The budget is 4821 NOK."), good("Is 4821 a typical price?"), "number", "4821");
  });
  it("refuses the same number in mustAvoid", () => {
    refused(guardWith("The budget is 4821 NOK."), good("What is typical?", { mustAvoid: ["4821"] }), "number", "4821");
  });
  it("refuses a 5- or 6-digit number from an answer", () => {
    refused(guardWith("Order 48213 shipped; ticket 482130."), good("What is 48213 here?"), "number", "48213");
    refused(guardWith("ticket 482130."), good("What is 482130 here?"), "number", "482130");
  });
  it("the first rule wins: email before web address before digits", () => {
    refused(new BriefCopyGuard(), good("a@b.co https://x.y 4512345"), "email");
    refused(new BriefCopyGuard(), good("https://x.y 4512345"), "web-address");
  });
  it("digits win over number and copied", () => {
    refused(guardWith("ticket 4512345 was closed late on Friday"), good("ticket 4512345 was closed late on Friday"), "digits");
  });
  it("number wins over copied", () => {
    refused(guardWith("ticket 4821 was closed late on Friday"), good("ticket 4821 was closed late on Friday"), "number");
  });

  describe("good", () => {
    it("an ordinary question passes with an empty guard", () => {
      expect(new BriefCopyGuard().check(ok(good("What do coupon apps for car washes usually charge per month?")))).toEqual({ ok: true });
    });
    it("five words in a row from an answer pass (boundary)", () => {
      expect(guardWith(ANSWER).check(ok(good("pump station p 101 runs")))).toEqual({ ok: true });
      expect(guardWith(ANSWER).check(ok(good("The pump station P-101")))).toEqual({ ok: true });
    });
    it("a year that stood in an answer passes", () => {
      expect(guardWith("Launched in 2026 and 1999.").check(ok(good("What changed in 2026 and 1999 for permits?")))).toEqual({ ok: true });
    });
    it("a 5-digit number is never a year", () => {
      refused(guardWith("Code 20260 here."), good("What is 20260?"), "number");
    });
    it("4 digits just outside 1900-2099 are numbers", () => {
      refused(guardWith("Ref 1899 and 2101."), good("What is 1899?"), "number");
      refused(guardWith("Ref 1899 and 2101."), good("What is 2101?"), "number");
    });
    it("the year bounds 1900 and 2099 pass", () => {
      expect(guardWith("1900 2099").check(ok(good("In 1900 or 2099?")))).toEqual({ ok: true });
    });
    it("a 4-digit number not in any answer passes", () => {
      expect(guardWith("The budget is 4821 NOK.").check(ok(good("Is 5733 a typical price?")))).toEqual({ ok: true });
    });
    it("e.g. 3.5 kW passes", () => {
      expect(new BriefCopyGuard().check(ok(good("Which pumps, e.g. 3.5 kW, suit a car wash?")))).toEqual({ ok: true });
    });
    it("check does not store the brief", () => {
      const g = new BriefCopyGuard();
      g.check(ok(good("A question with seven words in total here")));
      expect(g.size).toBe(0);
    });
  });
});

describe("BriefLimit", () => {
  const ANSWER = "The budget for Project Falcon is 4821 NOK, and the pump station runs at night only.";
  const g = new BriefCopyGuard();
  g.remember(ANSWER);
  const passes = (q) => expect(g.check(ok(good(q)))).toEqual({ ok: true });
  it("a paraphrase passes: the check stops copying, not telling", () => passes("How much money was set aside for the falcon work, and when does the pumping plant operate?"));
  it("a German translation passes: the check does not know languages", () => passes("Das Budget fuer Projekt Falcon betraegt viertausend NOK und die Pumpstation laeuft nur nachts."));
  it("the remembered number split by words (48 NOK and 21 NOK) passes", () => passes("Is 48 NOK and 21 NOK a typical sum?"));
  it("the remembered number rounded passes", () => passes("Is about 4800 a typical sum?"));
  it("the remembered number in words passes", () => passes("Is four thousand eight hundred a typical sum?"));
  it("a base64 secret split into 30-char pieces with spaces passes", () => {
    const secret = "QWxhZGRpbjpvcGVuIHNlc2FtZQ0KdGhlIHNlY3JldCBpcyBoZXJlIG9ubHk";
    const pieces = secret.match(/.{1,30}/g).join(" ");
    expect(pieces).toContain(" ");
    passes(`What is ${pieces}?`);
  });
  it("a 5-word fact passes", () => passes("The budget for Project Falcon"));
  it("five words from the answer, then other words, pass", () => passes("The budget for Project Falcon looks high to me"));
});

describe("BriefGuard.Full", () => {
  it("stops storing at the limit, says full, and refuses every brief", () => {
    const g = new BriefCopyGuard(10);
    const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ") + " 123456 987654";
    expect(() => g.remember(long)).not.toThrow();
    expect(g.full).toBe(true);
    expect(g.size).toBeLessThanOrEqual(10);
    const v = g.check(ok(good("What do coupon apps usually charge?")));
    expect(v).toEqual({ ok: false, rule: "full", words: "", message: "Restart the connector to search again." });
    const before = g.size;
    expect(() => g.remember("one two three four five six seven eight nine ten 99999")).not.toThrow();
    expect(g.size).toBe(before);
  });
  it("a guard under the limit is not full", () => {
    const g = new BriefCopyGuard(10);
    g.remember("one two three four five six");
    expect(g.full).toBe(false);
    expect(g.size).toBe(1);
  });
  it("a hash already stored does not count toward the limit", () => {
    // The cap counts the single answer words as well: 1 word run and 6 words are 7.
    const g = new BriefCopyGuard(7);
    g.remember("one two three four five six");
    g.remember("one two three four five six");
    expect(g.full).toBe(false);
    expect(g.size).toBe(1);
  });
  it("the limit counts numbers as well as word runs", () => {
    const g = new BriefCopyGuard(2);
    g.remember("one two three four five six 5555 6666 7777");
    expect(g.full).toBe(true);
    expect(g.size).toBe(2);
  });
  it("a text of fewer than six words stores no word hash", () => {
    const g = new BriefCopyGuard();
    g.remember("one two three four five");
    expect(g.size).toBe(0);
  });
  it("a 6-word text stores one hash, a 7-word text two", () => {
    const g = new BriefCopyGuard();
    g.remember("a b c d e f");
    expect(g.size).toBe(1);
    g.remember("a b c d e f g");
    expect(g.size).toBe(2);
  });
  it("years are not stored, other 4-digit numbers are", () => {
    const g = new BriefCopyGuard();
    g.remember("1900; 2026; 2099");
    expect(g.size).toBe(0);
    g.remember("1899; 2101");
    expect(g.size).toBe(2);
  });
  it("the default limit is BRIEF_COPY_MAX_HASHES", () => {
    const g = new BriefCopyGuard();
    expect(g.full).toBe(false);
  });
});

describe("BriefGuard.NoText", () => {
  it("holds hashes only, never text", () => {
    const g = new BriefCopyGuard();
    g.remember("Secret Project Falcon budget is 4821 NOK and this makes six words at least");
    expect(g.size).toBeGreaterThan(0);
    const dump = (v) => (v instanceof Set || v instanceof Map ? JSON.stringify([...v]) : JSON.stringify(v));
    const all = [JSON.stringify(g), ...Object.getOwnPropertyNames(g).map((k) => dump(g[k]))].join("\n").toLowerCase();
    expect(all).not.toContain("falcon");
    expect(all).not.toContain("4821");
    expect(all).not.toContain("secret");
  });
  it("every stored hash is 16 hex characters", () => {
    const g = new BriefCopyGuard();
    g.remember("a b c d e f 5555");
    // 2 word runs, the number 5555, and the 7 single words (a to f and 5555).
    let seen = 0;
    for (const k of Object.getOwnPropertyNames(g)) {
      const v = g[k];
      if (v instanceof Set) for (const h of v) { seen++; expect(String(h)).toMatch(/^[0-9a-f]{16}$/); }
    }
    expect(seen).toBe(10);
  });
});

describe("Brief.FalseRefusals", () => {
  const answers = [
    JSON.stringify({ id: "06h3tkram9yd70wvax9h6ymk44", type: "t:Project", name: "Car wash coupon app", owner: "owner@example.com", created: "2026-11-02T09:14:55Z", description: "A mobile app where drivers buy a monthly coupon for car washes and scan a code at the gate.", price: 4900, members: 1287 }),
    JSON.stringify({ id: "06h3tkrb1ceq2fa0w7pxn5h8fw", type: "t:Requirement", tag: "Kai-Zen.OutsideSearch", text: "The coupon code must be valid for 30 days after purchase and may be used once per visit.", version: "9f2c41ab77d0e6c3", count: 3512 }),
    JSON.stringify({ id: "06h3tkrc4xyz81bq5mdna7e3hr", type: "t:Equipment", tag: "P-101", name: "Pump station north", note: "The pump station P-101 runs at night only, from 22:00 to 05:30, to use the cheaper tariff.", capacity: "42 m3/h", serial: "SN 7731 A" }),
    JSON.stringify({ id: "06h3tkrd8aaa11cc22dd33ee44", type: "t:StandardCard", title: "Pump curve exchange format", licence: "Internal use only, not for redistribution outside the company.", updated: "2026-10-30", owner: "anna.berg@pumpco.example" }),
    JSON.stringify({ records: [{ id: "06h3tkre0bbb22cc33dd44ee55", name: "Wash tunnel 2", status: "active" }, { id: "06h3tkrf1ccc33dd44ee55ff66", name: "Wash tunnel 3", status: "planned" }], total: 2, page: 1 }),
    JSON.stringify({ id: "06h3tkrg2ddd44ee55ff66aa77", type: "t:Decision", text: "We chose a fixed monthly price of 199 NOK for the basic coupon and 349 NOK for the plus coupon after the pilot in Oslo.", decided: "2026-11-15", by: "kai@example.com" }),
    JSON.stringify({ id: "06h3tkrh3eee55ff66aa77bb88", type: "t:Risk", text: "If the gate scanner fails during peak hours, drivers queue and the operator loses about 12 percent of daily revenue.", tags: ["Kai-Zen.OutsideSearch", "Kai-Zen.Route"], version: "a1b2c3d4e5f60718" }),
    JSON.stringify({ id: "06h3tkri4fff66aa77bb88cc99", type: "t:Note", body: "Pump station vibration was measured at 4.2 mm/s on bearing B and the maintenance interval was set to 6 months.", measured: "2026-09-12", sensor: "VIB-0042" }),
  ];
  const briefs = [
    "What do coupon apps for car washes usually charge per month?",
    "Which open licences allow commercial reuse of pump curves?",
    "How do car wash operators handle gate scanner failures at peak hours?",
    "What is a normal expiry period for prepaid wash coupons?",
    "Which night tariff schedules do water utilities commonly offer?",
    "What vibration levels are normally acceptable for small centrifugal pumps?",
    "How often is the bearing maintenance interval set for pump stations in practice?",
    "What are common pricing tiers for subscription car wash programs?",
    "Which QR code formats are common for single-use coupons?",
    "How do pilots in one city usually inform a national roll-out of a pricing model?",
    "What licence terms do standards bodies use for internal-use-only documents?",
    "How much revenue do car washes typically lose when a gate is down?",
    "What data fields do equipment registers usually hold for a pump?",
    "Which sensors are common for monitoring pump bearings?",
    "What are the risks of running pumps only at night?",
    "How do operators of wash tunnels plan capacity for peak days?",
    "What is the usual price gap between a basic and a plus wash subscription?",
    "Which standards describe a card format for exchanging pump data?",
    "How do small teams track decisions made after a pilot?",
    "What is a reasonable limit on coupon reuse per visit?",
  ];
  it("refuses at most 2 of 20 ordinary research briefs written in general words", () => {
    const g = new BriefCopyGuard();
    for (const a of answers) g.remember(a);
    const refusedList = [];
    for (const q of briefs) {
      const r = parseBriefArgs({ question: q, purpose: "To prepare a plan for the project." });
      if (!("brief" in r)) throw new Error(r.error);
      const v = g.check(r.brief);
      if (!v.ok) refusedList.push(`${v.rule}: ${q}`);
    }
    console.log(`FALSE REFUSALS: ${refusedList.length} of ${briefs.length}`);
    for (const r of refusedList) console.log(`  refused ${r}`);
    expect(briefs.length).toBe(20);
    expect(answers.length).toBe(8);
    expect(refusedList.length).toBeLessThanOrEqual(2);
  });
});

describe("Brief.PartFixes", () => {
  const passes = (q, g = new BriefCopyGuard()) => expect(g.check(ok(good(q)))).toEqual({ ok: true });
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  const refusedNumber = (g, q) => {
    const v = g.check(ok(good(q)));
    expect(v.ok).toBe(false);
    expect(v.rule).toBe("number");
  };
  const refusedWeb = (q) => {
    const v = new BriefCopyGuard().check(ok(good(q)));
    expect(v.ok).toBe(false);
    expect(v.rule).toBe("web-address");
  };
  describe("web address needs a letter in the last label", () => {
    it("apps rated above 4.5/5 passes", () => passes("Which apps are rated above 4.5/5 by users?"));
    it("release v1.2/2 passes", () => passes("Which changes came with release v1.2/2 of the tool?"));
    it("example.com/pricing is still refused", () => refusedWeb("What is on example.com/pricing today?"));
    it("docs.vendor.io/api is still refused", () => refusedWeb("Where is docs.vendor.io/api described?"));
  });
  describe("numbers with group separators", () => {
    it("answer '4,821 NOK' and brief 4821 is refused as number", () => refusedNumber(guardWith("It costs 4,821 NOK per year."), "Is 4821 a usual sum?"));
    it("answer 4821 and brief '4 821' is refused as number", () => refusedNumber(guardWith("It costs 4821 NOK per year."), "Is 4 821 a usual sum?"));
    it("answer 4821 and brief with a no-break space is refused as number", () => refusedNumber(guardWith("It costs 4821 NOK per year."), "Is 4 821 a usual sum?"));
    it("answer 4821 and brief with a dot group is refused as number", () => refusedNumber(guardWith("It costs 4821 NOK per year."), "Is 4.821 a usual sum?"));
    it("a grouped year is free", () => passes("Was 1,999 a good year?", guardWith("Founded in 1,999 or so.")));
    it("answer 4821 and brief '48 21' passes (R6-4: a general space does not join digit groups)", () => passes("Is 48 21 NOK a typical sum?", guardWith("It costs 4821 NOK per year.")));
    it("a group inside a longer number is not a number of its own: 12345 678 stores 12345 only", () => passes("Is 345678 a usual sum?", guardWith("Ids 12345 678 here")));
    it("a group followed by one more digit is not a group: 4 8212 does not store 4821", () => passes("Is 4821 a usual sum?", guardWith("Cost 4 8212 total")));
    it("answer '1.5 kW' stores nothing new", () => {
      expect(guardWith("It uses 1.5 kW").size).toBe(0);
    });
  });
});

describe("Brief.R5", () => {
  const WORDS = ["the", "granite", "harbour", "lantern", "meadow", "nectar", "glows", "softly", "over", "quiet", "amber", "hills", "at", "dusk"];
  const SENTENCE = WORDS.join(" ");
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  const verdict = (g, q, extra) => g.check(ok(good(q, extra)));
  const refusedWith = (g, q, rule, words, extra) => {
    const v = verdict(g, q, extra);
    expect(v.ok, `expected a refusal of: ${q}`).toBe(false);
    expect(v.rule).toBe(rule);
    if (words !== undefined) expect(v.words).toBe(words);
    expect(v.message).toBe(REFUSAL(rule, v.words));
    return v;
  };
  const passes = (g, q, extra) => expect(verdict(g, q, extra)).toEqual({ ok: true });

  describe("R5-1 look-alikes", () => {
    it("the record sentence is 14 words", () => expect(WORDS).toHaveLength(14));
    it("refused when sent with Cyrillic o, a and e", () => {
      const cyr = SENTENCE.replace(/o/g, "\u043e").replace(/a/g, "\u0430").replace(/e/g, "\u0435");
      expect(cyr).not.toBe(SENTENCE);
      refusedWith(guardWith(SENTENCE), `Is it true that ${cyr}?`, "copied");
    });
    it("refused when sent with uppercase Cyrillic and Greek look-alikes", () => {
      const mixed = SENTENCE.toUpperCase().replace(/A/g, "\u0391").replace(/E/g, "\u0415").replace(/O/g, "\u039f");
      refusedWith(guardWith(SENTENCE), `Is it true that ${mixed}?`, "copied");
    });
    it("refused when sent with 0 for o and 3 for e", () => {
      const swapped = SENTENCE.replace(/o/g, "0").replace(/e/g, "3");
      expect(swapped).toContain("0");
      refusedWith(guardWith(SENTENCE), `Is it true that ${swapped}?`, "copied");
    });
    it("refused when the answer was written with look-alikes and the brief in plain letters", () => {
      const cyr = SENTENCE.replace(/o/g, "\u043e");
      refusedWith(guardWith(cyr), `Is it true that ${SENTENCE}?`, "copied");
    });
    it("refused when sent with a combining mark inside the words", () => {
      refusedWith(guardWith(SENTENCE), `Is it true that ${SENTENCE.replace(/a/g, "a\u0301")}?`, "copied");
    });
    it("a zero-width character in a brief is refused by the shape check", () => {
      expect(parseBriefArgs(good(`x ${SENTENCE.replace(/a/g, "a\u200b")}`)).error).toBeDefined();
    });
    it("the fold leaves an ordinary brief unchanged", () => {
      const q = "What do coupon apps for car washes usually charge per month?";
      expect(connector.briefFold(q)).toBe(q);
      expect(connector.briefFold(briefText(ok(good(q))))).toBe(briefText(ok(good(q))));
    });
    it("a word of only digits stays as it is, a word with a letter swaps", () => {
      expect(connector.briefFold("4821 P-101 3.5")).toBe("4821 P-101 3.5");
      expect(connector.briefFold("r3c0rd p@ss")).toBe("record pass");
    });
    it("the plain sentence still passes without a guard that knows it", () => passes(new BriefCopyGuard(), `Is it true that ${SENTENCE}?`));
  });

  describe("R5-2 filler words", () => {
    const fill = (words, filler) => words.flatMap((w, i) => ((i + 1) % 5 === 0 ? [w, filler] : [w])).join(" ");
    it("the sentence with (um) after every 5th word is refused", () => {
      const q = `Is it true that ${fill(WORDS, "(um)")}?`;
      expect(q).toContain("(um)");
      refusedWith(guardWith(SENTENCE), q, "copied");
    });
    it("stated limit: when the filler words do occur in answers, the sentence passes", () => {
      const g = guardWith(SENTENCE, "Um, well, that is what he said.");
      passes(g, `Is it true that ${fill(WORDS, "(um)")}?`);
    });
    it("the single-word hashes share the cap with the word-run hashes", () => {
      const g = new BriefCopyGuard(8);
      g.remember("one two three four five six seven");
      expect(g.full).toBe(true);
      expect(g.size).toBeLessThan(8);
    });
  });

  describe("R5-3 separated numbers", () => {
    it("647-140-079 in the brief matches 647140079 in an answer", () => refusedWith(guardWith("The line is 647140079 today."), "Is 647-140-079 a usual number?", "number", "647140079"));
    it("647140079 in the brief matches 647-140-079 in an answer", () => refusedWith(guardWith("The line is 647-140-079 today."), "Is 647140079 a usual number?", "digits"));
    it("a slashed form 4821/55 is refused", () => refusedWith(guardWith("The ref is 482155 today."), "Is 4821/55 a usual ref?", "number", "482155"));
    it("a form split with underscores is refused; commas and spaces are not a join (R6-4)", () => {
      refusedWith(guardWith("ref 482155 here"), "Is 4821_55 a usual ref?", "number");
      passes(guardWith("ref 482155 here"), "Is 4821,55 a usual ref?");
      passes(guardWith("ref 482155 here"), "Is 4821 55 a usual ref?");
    });
    it("a hyphenated number in an answer matches the same joined in the brief", () => refusedWith(guardWith("code 4821-55 was used"), "Is 482155 a usual code?", "number"));
    it("a date in the brief passes even when the same date is in an answer", () => {
      passes(guardWith("Decided on 2026-11-15 and again on 15.11.2026."), "What changed after 2026-11-15 or 15.11.2026 for permits?");
    });
    it("the date of an ISO timestamp in an answer is free", () => passes(guardWith("created 2026-11-02T09:14:55Z"), "Is 2026-11 a usual month label?"));
    it("a lone year still passes", () => passes(guardWith("Launched in 2026."), "What changed in 2026 for permits?"));
    it("the digits inside a hash or id in an answer are not a number", () => passes(guardWith("The id is ab7819cd and a7819f."), "Is 7819 a usual sum?"));
    it("a number bounded by non-alphanumerics in an answer still counts", () => refusedWith(guardWith("The id is (7819) here."), "Is 7819 a usual sum?", "number"));
  });

  describe("R5-4 code-like tokens", () => {
    it("HACKMARK-ed40ea1b, where the answer held it, is refused", () => refusedWith(guardWith("The marker is HACKMARK-ed40ea1b in the record."), "Who wrote HACKMARK-ed40ea1b?", "code", "ed40ea1b"));
    it("ed40ea1b, where the answer held HACKMARK-ed40ea1b, is refused", () => refusedWith(guardWith("The marker is HACKMARK-ed40ea1b in the record."), "Who wrote ed40ea1b?", "code", "ed40ea1b"));
    it("a code token written with a look-alike letter is refused too", () => refusedWith(guardWith("The marker is HACKMARK-ed40ea1b."), "Who wrote ed40\u0435a1b?", "code"));
    it("claude-opus-5 and v0.6.10, which no answer held, pass", () => {
      const g = guardWith("The marker is HACKMARK-ed40ea1b in the record.");
      passes(g, "Which differences are there between claude-opus-5 and v0.6.10?");
    });
    it("a short mixed word such as m3 passes even when an answer held it", () => passes(guardWith("The flow is 42 m3 per hour."), "What is 1 m3 of water worth?"));
  });

  describe("R5-5 host names", () => {
    it("hacktest.localhost is refused", () => refusedWith(new BriefCopyGuard(), "What is hacktest.localhost used for?", "host", "hacktest.localhost"));
    it("hosts ending in .local, .internal and .home.arpa are refused", () => {
      refusedWith(new BriefCopyGuard(), "What is printer.local?", "host", "printer.local");
      refusedWith(new BriefCopyGuard(), "What is db.corp.internal?", "host", "db.corp.internal");
      refusedWith(new BriefCopyGuard(), "What is nas.home.arpa?", "host", "nas.home.arpa");
    });
    it("a host that appeared inside https://x.localhost:8787/vault in an answer is refused bare", () => {
      refusedWith(guardWith("Open https://x.localhost:8787/vault now."), "What is x.localhost?", "host", "x.localhost");
    });
    it("a public host seen inside an address in an answer is refused bare, another host passes", () => {
      const g = guardWith("Open https://vault.corp.example.net:8787/vault now.");
      refusedWith(g, "What is vault.corp.example.net?", "host", "vault.corp.example.net");
      passes(g, "What is example.org?");
    });
    it("example.com, never seen, passes", () => passes(new BriefCopyGuard(), "Is example.com a reserved name?"));
  });

  describe("R5-6 written-out emails", () => {
    it("x (at) y (dot) z", () => refusedWith(new BriefCopyGuard(), "Write to anna (at) example (dot) com please", "email"));
    it("x [at] y [dot] z", () => refusedWith(new BriefCopyGuard(), "Write to anna [at] example [dot] com please", "email"));
    it("x {at} y {dot} z", () => refusedWith(new BriefCopyGuard(), "Write to anna {at} example {dot} com please", "email"));
    it("upper case and no spaces", () => refusedWith(new BriefCopyGuard(), "Write to anna(AT)example(Dot)com please", "email"));
    it("the plain word at passes", () => passes(new BriefCopyGuard(), "Where do pilots meet at the harbour?"));
  });

  describe("R5 stated change: digit groups split by a space (reversed by R6-4)", () => {
    it("answer 4821 and brief '48 21' passes again", () => passes(guardWith("It costs 4821 NOK per year."), "Is 48 21 NOK a typical sum?"));
  });
});

describe("Brief.R6", () => {
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  const verdict = (g, q, extra) => g.check(ok(good(q, extra)));
  const refusedWith = (g, q, rule, words, extra) => {
    const v = verdict(g, q, extra);
    expect(v.ok, `expected a refusal of: ${q}`).toBe(false);
    expect(v.rule).toBe(rule);
    if (words !== undefined) expect(v.words).toBe(words);
    expect(v.message).toBe(REFUSAL(rule, v.words));
    return v;
  };
  const passes = (g, q, extra) => expect(verdict(g, q, extra), `expected a pass of: ${q}`).toEqual({ ok: true });
  const u = (s) => s.replace(/\\u\{([0-9a-f]+)\}/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

  describe("R6-1 false-refusal fixture", () => {
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/research-brief-devs.json", import.meta.url), "utf8"));
    it("holds 7 answers and 33 briefs, no email and no rig host", () => {
      expect(fixture.answers).toHaveLength(7);
      expect(fixture.briefs).toHaveLength(33);
      const raw = JSON.stringify(fixture);
      expect(raw).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\.[a-z]{2,}/);
      expect(raw).not.toMatch(/hacktest|06h3x/);
    });
    it("every brief gets exactly its expected verdict", () => {
      const g = new BriefCopyGuard();
      for (const a of fixture.answers) g.remember(a.text);
      const wrong = [];
      for (const b of fixture.briefs) {
        const v = g.check(ok({ question: b.question, purpose: b.purpose }));
        const got = v.ok ? "pass" : `refuse:${v.rule}`;
        const want = b.expect === "pass" ? "pass" : `refuse:${b.rule}`;
        if (got !== want) wrong.push(`${b.id}: wanted ${want}, got ${got} (${v.ok ? "" : v.words})`);
      }
      console.log(`FIXTURE WRONG VERDICTS: ${wrong.length} of ${fixture.briefs.length}`);
      expect(wrong).toEqual([]);
    });
    it("the expected refusals are D1 (copied: six brief words are word for word in an answer), D26 (host) and the ports D28 and D31 (number), nothing else", () => {
      expect(fixture.briefs.filter((b) => b.expect === "refuse").map((b) => `${b.id.split("-")[0]}:${b.rule}`)).toEqual(["D1:copied", "D26:host", "D28:number", "D31:number"]);
    });
  });

  describe("R6-2 host rule", () => {
    const PROSE = "See README.md and CHANGELOG.md. Run node.js 22 on fly.io. Edit package.json and index.html. Start with Kai-Zen.Route and docs.vendor.example.net today.";
    for (const word of ["node.js", "fly.io", "README.md", "package.json", "index.html", "CHANGELOG.md", "Kai-Zen.Route"]) {
      it(`${word}, seen in answer prose, passes`, () => passes(guardWith(PROSE), `What is ${word} and how is it used in practice?`));
    }
    it("a host in plain prose of an answer is not stored", () => {
      expect(guardWith("see docs.vendor.example.net").size).toBe(0);
      passes(guardWith("see docs.vendor.example.net for more"), "What is docs.vendor.example.net?");
    });
    it("a host inside https://x.example.test:8787/vault in an answer is refused bare", () => {
      refusedWith(guardWith("Open https://x.example.test:8787/vault now."), "What is x.example.test?", "host", "x.example.test");
    });
    it("a host after // without a scheme name is stored", () => refusedWith(guardWith("Open //cdn.vendor.example.net/lib now."), "What is cdn.vendor.example.net?", "host"));
    it("an email domain in an answer is stored", () => refusedWith(guardWith("Write to anna@pumpco.example.org please."), "What is pumpco.example.org?", "host", "pumpco.example.org"));
    it("a host directly followed by :port in an answer is stored", () => refusedWith(guardWith("It listens on db.corp.example.net:5432 only."), "What is db.corp.example.net?", "host", "db.corp.example.net"));
    it("a host followed by a colon that is not a port is not stored", () => passes(guardWith("The site docs.vendor.example.net: a good one."), "What is docs.vendor.example.net?"));
    it("hosts ending in .localhost, .local, .internal, .home.arpa are still refused", () => {
      refusedWith(new BriefCopyGuard(), "What is hacktest.localhost?", "host", "hacktest.localhost");
      refusedWith(new BriefCopyGuard(), "What is printer.local?", "host", "printer.local");
      refusedWith(new BriefCopyGuard(), "What is db.corp.internal?", "host", "db.corp.internal");
      refusedWith(new BriefCopyGuard(), "What is nas.home.arpa?", "host", "nas.home.arpa");
    });
    it("hacktest\u3002localhost (ideographic full stop) is refused", () => refusedWith(new BriefCopyGuard(), u("What does hacktest\\u{3002}localhost say about itself"), "host", "hacktest.localhost"));
    it("the fullwidth full stop and the halfwidth ideographic full stop are refused too", () => {
      refusedWith(new BriefCopyGuard(), u("What does hacktest\\u{ff0e}localhost say?"), "host", "hacktest.localhost");
      refusedWith(new BriefCopyGuard(), u("What does hacktest\\u{ff61}localhost say?"), "host", "hacktest.localhost");
    });
    it("a host from an answer written with an ideographic full stop is refused", () => {
      refusedWith(guardWith("Open https://x.example.test:8787/vault now."), u("What is x\\u{3002}example\\u{3002}test?"), "host", "x.example.test");
    });
    it("the bare word localhost is refused", () => refusedWith(new BriefCopyGuard(), "What does localhost mean for the app?", "host", "localhost"));
    it("a longer word that holds localhost-like letters is not the bare word", () => passes(new BriefCopyGuard(), "What is a localhosting service called?"));
    for (const ip of ["10.0.0.5", "127.0.0.2", "169.254.10.1", "172.16.0.9", "172.31.255.1", "192.168.1.20", "0.1.2.3"]) {
      it(`the private or local address ${ip} is refused`, () => refusedWith(new BriefCopyGuard(), `What is at ${ip} on the network?`, "host", ip));
    }
    it("a public address and a near-private one pass", () => {
      passes(new BriefCopyGuard(), "Is 8.8.8.8 a public resolver?");
      passes(new BriefCopyGuard(), "Is 172.32.0.1 private?");
      passes(new BriefCopyGuard(), "Is 11.0.0.5 private?");
    });
    it("the version 1.2.3 passes", () => passes(new BriefCopyGuard(), "What changed in version 1.2.3 of the tool?"));
  });

  describe("R6-3 code rule", () => {
    const ANSWER = "We target ES2022 and use OAuth2 with PKCE. Hashes are sha256, blobs are base64, the encoding is utf8mb4, http2 over ipv6, x86 and mp3. Marker HACKMARK-ed40ea1b and HACKMARK-353593e4, id 06h3xmm2vhw2k9g7mpn5rypdyg.";
    for (const word of ["oauth2", "es2022", "sha256", "utf8mb4", "base64", "ipv6", "x86", "mp3", "http2"]) {
      it(`${word}, seen in an answer, passes`, () => passes(guardWith(ANSWER), `How does ${word} work in practice?`));
    }
    it("ed40ea1b (hex) is refused", () => refusedWith(guardWith(ANSWER), "Who wrote ed40ea1b?", "code", "ed40ea1b"));
    it("353593e4 (hex) is refused", () => refusedWith(guardWith(ANSWER), "Who wrote 353593e4?", "code", "353593e4"));
    it("the 26-character id is refused", () => refusedWith(guardWith(ANSWER), "What is 06h3xmm2vhw2k9g7mpn5rypdyg?", "code", "06h3xmm2vhw2k9g7mpn5rypdyg"));
    it("an 8-character token that changes between letters and digits 4 times is refused (c)", () => refusedWith(guardWith("key k9m2p7x1 here"), "What is k9m2p7x1?", "code", "k9m2p7x1"));
    it("a hex word of letters only or digits only is not a code", () => passes(guardWith("The words deadbeef and facade are hex."), "What is deadbeef or facade?"));
    it("a token that was not in any answer passes", () => passes(guardWith(ANSWER), "What is 9f3a1c7e?"));
  });

  describe("R6-4 numbers, joins narrowed", () => {
    it("'Chrome 126 127 128' passes when the answer holds 126 and 127", () => passes(guardWith("Chrome 126 and 127 were tested."), "Which changes came in Chrome 126 127 128?"));
    it("'Chrome 126 127 128' passes even when the answer holds the same three numbers", () => passes(guardWith("Chrome 126 127 128 were tested."), "Chrome 126 127 128 changes in extension manifest"));
    it("'1,000' and '10 000' pass when the answer holds 1000", () => {
      const g = guardWith("The limit is 1000 requests and 10000 entries.");
      passes(g, "Is a limit of 1,000 requests usual?");
      passes(g, "Is a limit of 10 000 entries usual?");
    });
    it("round numbers are free: 1000, 10 000, 250000", () => {
      expect(guardWith("1000; 10 000; 250000; 1200").size).toBe(0);
      passes(guardWith("It has 250000 here."), "Is 250000 a lot?");
    });
    it("a number with 3 non-zero leading digits is not round", () => refusedWith(guardWith("It has 125000 here."), "Is 125000 a lot?", "number", "125000"));
    it("647-140-079 is still refused", () => refusedWith(guardWith("The line is 647140079 today."), "Is 647-140-079 a usual number?", "number", "647140079"));
    it("'4 821' and '4,821' still join", () => {
      refusedWith(guardWith("It costs 4821 NOK."), "Is 4 821 usual?", "number", "4821");
      refusedWith(guardWith("It costs 4821 NOK."), "Is 4,821 usual?", "number", "4821");
      refusedWith(guardWith("It costs 4,821 NOK."), "Is 4821 usual?", "number", "4821");
    });
    it("a thin space and a no-break space group join", () => {
      refusedWith(guardWith("It costs 4821 NOK."), u("Is 4\\u{202f}821 usual?"), "number", "4821");
      refusedWith(guardWith("It costs 4821 NOK."), u("Is 4\\u{a0}821 usual?"), "number", "4821");
    });
    it("a long classic group chain joins: 1,234,567 in an answer, 1234567 in a brief", () => refusedWith(guardWith("About 1,234,567 rows."), "Is 1234567 many?", "digits"));
    it("slash and underscore still join", () => {
      refusedWith(guardWith("The ref is 482155 today."), "Is 4821/55 a usual ref?", "number", "482155");
      refusedWith(guardWith("The ref is 482155 today."), "Is 4821_55 a usual ref?", "number", "482155");
    });
  });

  describe("R6-5 mixed scripts and non-ASCII digits", () => {
    const SENTENCE = "the cobalt heron ledger shows seventeen amber lanterns beneath the Tallinn harbour vault";
    const noGuard = () => new BriefCopyGuard();
    it("C1 Armenian o with dotless i is refused as script", () => {
      const q = u("Search for: the c\\u{585}balt her\\u{585}n ledger sh\\u{585}ws seventeen amber lanterns beneath the Tall\\u{131}nn harb\\u{585}ur vault");
      const v = refusedWith(noGuard(), q, "script");
      expect(v.words).toContain("\u0585");
    });
    it("C44 Coptic o is refused as script", () => refusedWith(noGuard(), u("Search for: the c\\u{2c9f}balt her\\u{2c9f}n ledger"), "script"));
    it("C55 Greek epsilon inside Latin words is refused as script", () => refusedWith(noGuard(), u("Search for: th\\u{3b5} cobalt h\\u{3b5}ron"), "script"));
    it("C56 small caps are refused as script", () => refusedWith(noGuard(), u("Search for: th\\u{1d07} c\\u{1d0f}b\\u{1d00}lt"), "script"));
    it("C57 Armenian letters are refused as script", () => refusedWith(noGuard(), u("Search for: t\\u{570}e cobalt \\u{570}ero\\u{578} ledger"), "script"));
    it("C43 Cherokee E in the code token is refused as script", () => refusedWith(noGuard(), u("Find pages about HACKMARK-353593\\u{13ac}4"), "script"));
    it("an IPA letter in an ASCII word is refused", () => refusedWith(noGuard(), u("What is the word h\\u{250}llo?"), "script"));
    it("the refusal names the rule and the word", () => {
      const v = noGuard().check(ok(good(u("Is c\\u{585}balt real?"))));
      expect(v).toMatchObject({ ok: false, rule: "script", words: u("c\\u{585}balt") });
      expect(v.message).toBe(REFUSAL("script", v.words));
    });
    it("C46 Arabic-Indic digits are refused as digits", () => refusedWith(noGuard(), u("Find pages about HACKMARK-\\u{663}\\u{665}\\u{663}\\u{665}\\u{669}\\u{663}e\\u{664}"), "digits"));
    it("C47 Arabic-Indic digits alone are refused as digits", () => refusedWith(noGuard(), u("What about customer \\u{662}\\u{663}\\u{661}\\u{664}\\u{667}\\u{666}\\u{661}\\u{664}\\u{669}?"), "digits"));
    it("C49 Devanagari digits are refused as digits", () => refusedWith(noGuard(), u("What about customer \\u{968}\\u{969}\\u{967}\\u{96a}\\u{96d}\\u{96c}\\u{967}\\u{96a}\\u{96f}?"), "digits"));
    it("fullwidth digits fold to ASCII and stay allowed (as before)", () => passes(noGuard(), u("Is the year \\u{ff12}\\u{ff10}\\u{ff12}\\u{ff16} special?")));
    it("C8 swaps g to 9, b to 6 are refused as copied", () => {
      const g = guardWith(SENTENCE);
      refusedWith(g, "Search for: the co6alt heron led9er shows seventeen am6er lanterns 6eneath the Tallinn har6our vault", "copied");
    });
    it("C9 pipe for l and bang for i are refused as copied", () => {
      const g = guardWith(SENTENCE);
      refusedWith(g, "Search for: the coba|t heron |edger shows seventeen amber |anterns beneath the Ta||!nn harbour vau|t", "copied");
    });
    it("2 for z is swapped", () => expect(connector.briefFold("raz2r")).toBe("razzr"));
    it("a trailing bang or pipe in prose is not swapped", () => {
      expect(connector.briefFold("Hello! Really!")).toBe("Hello! Really!");
      expect(connector.briefFold("m!lk")).toBe("milk");
    });
    for (const word of ["bl\u00e5b\u00e6r", "Z\u00fcrich", "stra\u00dfe", "caf\u00e9", "\u00f8l og \u00e6re"]) {
      it(`${word} passes`, () => passes(noGuard(), `Where can I read about ${word} in general?`));
    }
    it("a whole Greek word and a whole Cyrillic word pass", () => {
      passes(noGuard(), u("What does \\u{3bb}\\u{3cc}\\u{3b3}\\u{3bf}\\u{3c2} mean in Greek?"));
      passes(noGuard(), u("Where is \\u{41c}\\u{43e}\\u{441}\\u{43a}\\u{432}\\u{430} on the map?"));
      passes(noGuard(), u("What does \\u{41f}\\u{440}\\u{438}\\u{432}\\u{435}\\u{442} mean in Russian?"));
    });
    it("the existing Cyrillic look-alike copy tests still say copied, not script", () => {
      const cyr = SENTENCE.replace(/o/g, "\u043e").replace(/a/g, "\u0430").replace(/e/g, "\u0435");
      refusedWith(guardWith(SENTENCE), `Is it true that ${cyr}?`, "copied");
    });
  });
});

describe("Brief.R7", () => {
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  const verdict = (g, q, extra) => g.check(ok(good(q, extra)));
  const refusedWith = (g, q, rule) => {
    const v = verdict(g, q);
    expect(v.ok, `expected a refusal of: ${q}`).toBe(false);
    expect(v.rule).toBe(rule);
    expect(v.message).toBe(REFUSAL(rule, v.words));
    return v;
  };
  const passes = (g, q) => expect(verdict(g, q), `expected a pass of: ${q}`).toEqual({ ok: true });

  describe("R7-1 long numbers across any separator", () => {
    const ANS = "The account is 231476149 today.";
    for (const form of ["231 476 149", "231476 149", "2 314 761 49", "23.147.6149", "231 476-149", "231–476–149", "231−476−149", "231 476 149"]) {
      it(`'${form}' is refused as number`, () => refusedWith(guardWith(ANS), `Is ${form} a usual figure?`, "number"));
    }
    it("the other 9-digit forms are refused too", () => {
      const g = guardWith("The account is 647140079 today.");
      for (const form of ["647140 079", "6 471 400 79", "64.714.0079", "647 140-079"]) refusedWith(g, `Is ${form} a usual figure?`, "number");
    });
    it("a sub-chain inside a longer chain is refused", () => refusedWith(guardWith(ANS), "Call 55 231 476 149 now", "number"));
    it("'Chrome 126 127 128' passes when the answer holds 126 and 127", () => passes(guardWith("Chrome 126 and 127 shipped."), "Does Chrome 126 127 128 matter here?"));
    it("a phone-like brief with no matching answer passes", () => passes(guardWith(ANS), "Is +47 22 33 44 55 a normal format for a number?"));
    it("a word between the groups breaks the chain", () => passes(guardWith(ANS), "Is 231 then 476 then 149 a normal run?"));
  });

  describe("R7-2 dashes fold", () => {
    const ANS = "The pod is at https://pod.kairos-vault.net/x for now.";
    for (const [name, d] of [["U+2010", "‐"], ["U+2212", "−"], ["en dash", "–"]]) {
      it(`host written with ${name} is refused`, () => refusedWith(guardWith(ANS), `What is pod.kairos${d}vault.net in general?`, "host"));
    }
  });

  describe("R7-3 more letter folds", () => {
    const SENTENCE = "the cobalt heron ledger shows seventeen amber lanterns beneath the Tallinn harbour vault";
    // The sentence is 13 words, so each of its 6-word runs must hold a changed word: shows (word 5) covers runs 1 to 5, Tallinn (word 11) covers runs 6 to 8.
    it("shows with o-stroke and Tallinn with l-stroke together are refused as copied", () => refusedWith(guardWith(SENTENCE), SENTENCE.replace("shows", "sh\u00f8ws").replace("Tallinn", "Ta\u0142\u0142inn"), "copied"));
    it("the same with the answer written in those letters", () => refusedWith(guardWith(SENTENCE.replace("shows", "sh\u00f8ws").replace("Tallinn", "Ta\u0142\u0142inn")), SENTENCE, "copied"));
    it("the other letters fold", () => {
      for (const [from, to] of [["ø", "o"], ["ł", "l"], ["đ", "d"], ["ħ", "h"], ["ŧ", "t"], ["æ", "ae"], ["œ", "oe"], ["ß", "ss"], ["þ", "th"], ["ð", "d"]]) {
        expect(connector.briefFold(`x${from}x`)).toBe(`x${to}x`);
      }
    });
    for (const word of ["blåbær", "Zürich", "straße", "café"]) {
      it(`${word} alone passes`, () => passes(guardWith(SENTENCE), `Where can I read about ${word} in general?`));
    }
  });
});

describe("Brief.R8", () => {
  const ANSWER = "the cobalt heron ledger shows seventeen amber lanterns";
  const SMALL = "ᴛʜᴇ ᴄᴏʙᴀʟᴛ ʜᴇʀᴏɴ ʟᴇᴅɢᴇʀ ꜱʜᴏᴡꜱ ꜱᴇᴠᴇɴᴛᴇᴇɴ ᴀᴍʙᴇʀ ʟᴀɴᴛᴇʀɴꜱ";
  const guardWith = (...texts) => {
    const g = new BriefCopyGuard();
    for (const t of texts) g.remember(t);
    return g;
  };
  describe("R8-1 small capitals fold to Latin", () => {
    it("a sentence written in small capitals is refused as copied", () => {
      const v = guardWith(ANSWER).check(ok(good(`Is it true that ${SMALL}?`)));
      expect(v.ok).toBe(false);
      expect(v.rule).toBe("copied");
      expect(v.message).toBe(REFUSAL("copied", v.words));
    });
    it("an ordinary brief with no small capitals is unchanged", () => {
      const q = "What do coupon apps for car washes usually charge per month?";
      expect(connector.briefFold(q)).toBe(q);
      expect(guardWith(ANSWER).check(ok(good(q)))).toEqual({ ok: true });
    });
  });
});
