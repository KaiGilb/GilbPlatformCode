/**
 * Pure helpers for a Grok code turn. No imports: the one-file build inlines this file by stripping exports only.
 * The box itself stays in codeBox.ts. This file never opens a sign-in file and never names a path.
 */

export const GROK_CODE_ITSELF = "Grok does the code work itself. It has no separate coding, writing or reading helper.";
export const GROK_CODE_ENDED = "This turn has ended. Start a new one.";
export const GROK_CODE_TOOLS = ["code_run", "code_output", "code_stop", "code_read", "code_write", "code_edit", "code_list", "code_search"] as const;

/** Kept failures flip hello's codeTurns off. A folder-specific sentence refuses only that turn. */
const SYSTEMIC_PREFIXES = [
  "Code with Grok is not available on this system yet.",
  "sandbox-exec is not",
  "Perl is not",
  "The box could not",
  "The box did not",
  "The box was given",
  "The profile was not",
  "The check left",
  "A write ",
  "A secret ",
  "A Grok sign-in",
  "The bridge port",
  "A local port",
  "A signal ",
];

export function grokBoxFailureIsSystemic(reason: string): boolean {
  return SYSTEMIC_PREFIXES.some((p) => reason.startsWith(p));
}

export interface GrokCodeTextBits {
  standards: string;
  git: string;
  appFolder: string;
  preview: string;
  handoff: string;
  /** The folder's own name, with control characters already removed by the caller when it can. */
  folderName?: string;
  /** The top of the folder, already a marked block, or the empty sentence. */
  folderTop?: string;
}

/** Shown when the person declines a code card. A written reason, when there is one, comes first. */
export const GROK_SAID_NO = "The person said no to this. Do not try another way to do the same. Stop and tell them what you wanted to do.";

/** The tool answer for a declined card. The default decline is replaced. Any other message is the person's reason and comes first. */
export function grokSaidNo(message: string): string {
  const reason = message.trim();
  if (!reason || reason === "The person declined.") return GROK_SAID_NO;
  return `${reason}\n${GROK_SAID_NO}`;
}

/** The sentences added for a Grok code turn, before the gilb-tool sentence. The caller supplies the shared sentences. An empty standards string is left out. */
export function grokCodeAddedText(bits: GrokCodeTextBits): string {
  const head = "You work in the chosen folder through these code tools: gilb__code_run, gilb__code_output, gilb__code_stop, gilb__code_read, gilb__code_write, gilb__code_edit, gilb__code_list, gilb__code_search. Call each one with use_tool. Nothing outside the folder can be written. Full computer access does not widen this: you stay inside the folder's box.";
  const name = typeof bits.folderName === "string" ? bits.folderName.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  const where = `${name ? `The folder is named ${name}. ` : ""}code_run and every path start in that folder. Your own working directory is an empty folder with nothing to find, and there is nothing to look for outside. Start with the work.`;
  const several = "Read and write several files in one step, and run the test in the same step as the last write when you can.";
  const parts = [head, where];
  if (typeof bits.folderTop === "string" && bits.folderTop.trim()) parts.push(bits.folderTop.trim());
  if (bits.standards) parts.push(bits.standards);
  if (bits.git) parts.push(bits.git);
  parts.push(several);
  if (bits.appFolder) parts.push(bits.appFolder);
  if (bits.preview) parts.push(bits.preview);
  if (bits.handoff) parts.push(bits.handoff);
  return parts.filter((p) => p.length > 0).join(" ");
}

export function grokCodeChanges(name: string): boolean {
  return name === "code_run" || name === "code_write" || name === "code_edit";
}

/** A wrong type is refused before anyone is asked and before anything runs. The sentences are the box's own. */
export function grokCodeGuard(name: string, args: Record<string, unknown>): string | null {
  if (name === "code_run") {
    if (typeof args.command !== "string" || args.command.length === 0) return "Pass a command to run.";
    return null;
  }
  if (name === "code_write") {
    if (typeof args.path !== "string") return "Pass a path inside the folder.";
    if (typeof args.content !== "string") return "Pass the file content as text.";
    return null;
  }
  if (name === "code_edit") {
    if (typeof args.path !== "string") return "Pass a path inside the folder.";
    if (typeof args.old !== "string" || args.old.length === 0) return "Pass the text to replace.";
    if (typeof args.new !== "string") return "Pass the new text.";
    return null;
  }
  return null;
}

/** The card uses Claude's tool names, so the page needs no change. */
export function grokCodeCard(name: string, args: Record<string, unknown>): { tool: string; input: Record<string, unknown> } | null {
  if (name === "code_run" && typeof args.command === "string") return { tool: "Bash", input: { command: args.command } };
  if (name === "code_write" && typeof args.path === "string" && typeof args.content === "string") return { tool: "Write", input: { file_path: args.path, content: args.content } };
  if (name === "code_edit" && typeof args.path === "string" && typeof args.old === "string" && typeof args.new === "string") {
    return { tool: "Edit", input: { file_path: args.path, old_string: args.old, new_string: args.new } };
  }
  return null;
}

/** One line for the activity event, at the start of the call. Newlines collapse. No longer than 400 characters. */
export function grokCodeSummary(name: string, args: Record<string, unknown>): string {
  const raw = typeof args.command === "string" ? args.command
    : typeof args.path === "string" ? args.path
      : typeof args.id === "string" ? args.id
        : typeof args.pattern === "string" ? args.pattern
          : name;
  const flat = raw.replace(/[\r\n]+/g, " ").trim();
  return flat.length > 400 ? flat.slice(0, 400) : flat;
}
