// @vitest-environment node
// ResearchHandOff release A: the brief check. Pure functions: nothing here touches the network or the disk.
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
      refused(guardWith("Ref 1899 and 2100."), good("What is 1899?"), "number");
      refused(guardWith("Ref 1899 and 2100."), good("What is 2100?"), "number");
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
    g.remember("1899; 2100");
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
    it("answer 4821 and brief '48 21' is now refused as number (R5-3: a space joins digit groups)", () => refusedNumber(guardWith("It costs 4821 NOK per year."), "Is 48 21 NOK a typical sum?"));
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
    it("a form split with underscores, commas and spaces is refused", () => {
      refusedWith(guardWith("ref 482155 here"), "Is 4821_55 a usual ref?", "number");
      refusedWith(guardWith("ref 482155 here"), "Is 4821,55 a usual ref?", "number");
      refusedWith(guardWith("ref 482155 here"), "Is 4821 55 a usual ref?", "number");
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

  describe("R5 stated change: digit groups split by a space", () => {
    it("answer 4821 and brief '48 21' is now refused", () => refusedWith(guardWith("It costs 4821 NOK per year."), "Is 48 21 NOK a typical sum?", "number", "4821"));
  });
});
