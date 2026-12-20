// The commands the person pastes in Terminal. They download the bridge from the APP that is showing them (so the app
// decides what runs, and the file is the one it shipped) and run it.
//
// ONE BRIDGE PER APP (0.6.2). Every app keeps its own bridge file, port, state folder and login-item label on the person's computer,
// so one app's Connect command never replaces another app's bridge. GilbApp keeps the bridge's own defaults, byte for byte.

/** The file name an app serves the bridge under. Serve `bridge/bridge.mjs` from this package under this name. */
export const BRIDGE_FILE_NAME = "claude-code-bridge.mjs";

/** Where GilbApp's own bridge lives on the person's computer. Another app gets its own file (see `bridgeIdentity`). */
export const BRIDGE_LOCAL_PATH = "~/.gilb-claude-code-bridge.mjs";

/** The same place, written for PowerShell (double quotes keep a profile folder with a space in one piece). */
export const BRIDGE_LOCAL_PATH_WINDOWS = '"$HOME\\.gilb-claude-code-bridge.mjs"';

/** The app id of GilbApp itself: the only app that runs the bridge's own defaults. */
export const GILBAPP_APP_ID = "gilbapp";

/**
 * What GilbApp's always-on bridge is called on the person's computer: the bridge's own defaults (its `--port`, `--state-dir` and `--label`
 * left out). An app that is not GilbApp must never run with them, or it replaces GilbApp's bridge file and fights it for the port.
 */
export const GILBAPP_BRIDGE = {
  fileName: ".gilb-claude-code-bridge.mjs",
  port: 47821,
  stateDirName: ".gilb-claude-code-bridge",
  label: "com.gilb.claude-code-bridge",
} as const;

/** The first port of the range an app's own bridge port is taken from (the app id decides where in it). Clear of 47821. */
const OWN_PORT_BASE = 47900;
const OWN_PORT_SPAN = 1000;

export interface BridgeCommandsOpts {
  /** The app's origin (no path), e.g. `window.location.origin`. */
  origin: string;
  /** Where the app serves its files from, e.g. Vite's `import.meta.env.BASE_URL`. Default "/". */
  basePath?: string;
  /** Overrides `origin` + `basePath`: the full URL of the served bridge file. */
  bridgeFileUrl?: string;
  /**
   * The app's own origin, to be allowed by the bridge (`--allow-origin`, kept by `--install`). REQUIRED for every app but
   * the Gilb ones the bridge already lists: without it the bridge refuses the app's page. Pass `window.location.origin`.
   */
  allowOrigin?: string;
  /**
   * The app's own short id (lower-case letters, digits and hyphens, 1 to 32, starting with a letter), e.g. `"testbot"`. It names the app's own bridge
   * file, state folder, login-item label and port, so this app's bridge lives beside GilbApp's and every other app's. Say it: the same id every time,
   * in every build of the app (a changed id is a second bridge on the person's computer).
   * Left out: GilbApp's own values when `allowOrigin` is also left out (GilbApp's call); otherwise an id taken from `allowOrigin`'s host.
   * `"gilbapp"` is GilbApp's own bridge and gives the bridge's defaults.
   */
  appId?: string;
  /** Overrides for one value of the app's own bridge. Rarely needed. File name in the home folder, e.g. `.testbot-claude-code-bridge.mjs`. */
  fileName?: string;
  /** The app's bridge port on this computer's loopback address (1024 to 65535). Default: one taken from `appId`, in 47900 to 48899. Give the client the same port (see `identity.port`). */
  port?: number;
  /** The app's bridge state folder name in the home folder, e.g. `.testbot-claude-code-bridge`. */
  stateDirName?: string;
  /** The app's login-item label (macOS LaunchAgent), e.g. `com.gilb.testbot-claude-code-bridge`. */
  label?: string;
}

/** Where one app's bridge lives on the person's computer. Every field is a value the commands use. */
export interface BridgeIdentity {
  appId: string;
  /** True for GilbApp's own bridge: the commands then carry no `--port`, `--state-dir` or `--label`, exactly as before 0.6.2. */
  gilbApp: boolean;
  fileName: string;
  port: number;
  stateDirName: string;
  label: string;
  /** `~/<fileName>`, as pasted on macOS and Linux. */
  localPath: string;
  /** `"$HOME\<fileName>"`, as pasted in PowerShell. */
  localPathWindows: string;
}

export interface BridgeCommands {
  /** One-off: download and run in this Terminal window. */
  start: string;
  /** Always on (macOS and Linux): download, then install a login item that keeps the bridge running. */
  install: string;
  /** Prints the current pairing code when the bridge runs without a window. */
  code: string;
  /**
   * The same three lines for PowerShell on Windows. They run in Windows PowerShell 5.1 (`powershell.exe`) and PowerShell 7 (`pwsh`):
   * `curl.exe` (in 5.1 `curl` is an alias of Invoke-WebRequest), `;` and `if ($?)` (5.1 has no `&&`), and `$HOME`.
   */
  windows: { start: string; install: string; code: string };
  /** The app's own bridge: its id, file, port, state folder and label. The client's `bridgeUrl` is the loopback address with `identity.port` (see the README). */
  identity: BridgeIdentity;
}

/** Only characters an origin has, so a value can never carry shell syntax into the line the person pastes. */
const SHELL_SAFE = /^[A-Za-z0-9:/._\-[\]]+$/;
const APP_ID = /^[a-z][a-z0-9-]{0,31}$/;
const FILE_NAME = /^\.?[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.mjs$/;
const FOLDER_NAME = /^\.?[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9.-]{0,120}$/;

function checked(label: string, value: string): string {
  if (!SHELL_SAFE.test(value) || !/^https?:\/\/[^/]/.test(value)) {
    throw new Error(`${label} must be a plain http(s) URL such as https://app.example.com; got ${JSON.stringify(value)}`);
  }
  return value;
}

function originOf(label: string, value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`${label} must be an origin such as https://app.example.com (use window.location.origin); got ${JSON.stringify(value)}`);
  }
}

export function bridgeFileUrl(origin: string, basePath = "/"): string {
  const trimmed = basePath.replace(/^\/+|\/+$/g, "");
  const base = trimmed ? `/${trimmed}/` : "/";
  return `${origin.replace(/\/+$/, "")}${base}${BRIDGE_FILE_NAME}`;
}

/** An app id from an origin's host, for an app that did not say its own: `https://app.example.com:8443` gives `app-example-com-8443`. */
function appIdFromOrigin(origin: string): string {
  const u = new URL(origin);
  const raw = `${u.hostname}${u.port ? `-${u.port}` : ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const id = (/^[a-z]/.test(raw) ? raw : `app-${raw}`).slice(0, 32).replace(/-+$/, "");
  if (!APP_ID.test(id)) throw new Error(`Give bridgeCommands an appId: none could be made from ${JSON.stringify(origin)}.`);
  return id;
}

/** A port in the app range from the app id: the same id always gives the same port (FNV-1a, 32 bit). */
function portFromAppId(appId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < appId.length; i++) {
    h ^= appId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return OWN_PORT_BASE + (h % OWN_PORT_SPAN);
}

/**
 * Which bridge this app runs on the person's computer.
 *
 * - GilbApp (it passes no `appId` and no `allowOrigin`, or `appId: "gilbapp"`): the bridge's own defaults, unchanged.
 * - Any other app: its own file, state folder, label and port, made from its `appId` (or from `allowOrigin`'s host when it gave none). The four may each be
 *   overridden. A value that equals one of GilbApp's own is refused for such an app: it would replace GilbApp's bridge.
 *
 * @throws when a value is malformed, or when an app that is not GilbApp would run on GilbApp's file, state folder, label or port
 */
export function bridgeIdentity(opts: Partial<BridgeCommandsOpts>): BridgeIdentity {
  const named = opts.appId !== undefined;
  if (named && !APP_ID.test(opts.appId!)) {
    throw new Error(`appId must be lower-case letters, digits and hyphens, starting with a letter (1 to 32), such as "testbot"; got ${JSON.stringify(opts.appId)}`);
  }
  const appId = named ? opts.appId! : opts.allowOrigin ? appIdFromOrigin(originOf("allowOrigin", opts.allowOrigin)) : GILBAPP_APP_ID;
  const gilbApp = appId === GILBAPP_APP_ID;
  const own = (suffix: string): string => `${appId}-claude-code-bridge${suffix}`;
  const fileName = opts.fileName ?? (gilbApp ? GILBAPP_BRIDGE.fileName : `.${own(".mjs")}`);
  const stateDirName = opts.stateDirName ?? (gilbApp ? GILBAPP_BRIDGE.stateDirName : `.${own("")}`);
  const label = opts.label ?? (gilbApp ? GILBAPP_BRIDGE.label : `com.gilb.${own("")}`);
  const port = opts.port ?? (gilbApp ? GILBAPP_BRIDGE.port : portFromAppId(appId));
  if (!FILE_NAME.test(fileName)) throw new Error(`fileName must be a plain file name ending in .mjs, such as ".testbot-claude-code-bridge.mjs"; got ${JSON.stringify(fileName)}`);
  if (!FOLDER_NAME.test(stateDirName)) throw new Error(`stateDirName must be a plain folder name such as ".testbot-claude-code-bridge"; got ${JSON.stringify(stateDirName)}`);
  if (!LABEL.test(label)) throw new Error(`label must be letters, digits, dots and hyphens such as "com.gilb.testbot-claude-code-bridge"; got ${JSON.stringify(label)}`);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`port must be a whole number from 1024 to 65535; got ${JSON.stringify(port)}`);
  if (!gilbApp) {
    const clash = (what: string): never => {
      throw new Error(`The ${what} of the "${appId}" bridge is GilbApp's own: the app would replace GilbApp's bridge. Give the app its own ${what} (or leave it out, and one is made from appId).`);
    };
    if (fileName === GILBAPP_BRIDGE.fileName) clash("fileName");
    if (stateDirName === GILBAPP_BRIDGE.stateDirName) clash("stateDirName");
    if (label === GILBAPP_BRIDGE.label) clash("label");
    if (port === GILBAPP_BRIDGE.port) clash("port");
  }
  return {
    appId,
    gilbApp,
    fileName,
    port,
    stateDirName,
    label,
    localPath: `~/${fileName}`,
    localPathWindows: `"$HOME\\${fileName}"`,
  };
}

export function bridgeCommands(opts: BridgeCommandsOpts): BridgeCommands {
  const url = checked("The bridge file URL (origin, basePath or bridgeFileUrl)", opts.bridgeFileUrl ?? bridgeFileUrl(opts.origin, opts.basePath));
  const allow = opts.allowOrigin ? ` --allow-origin ${checked("allowOrigin", originOf("allowOrigin", opts.allowOrigin))}` : "";
  const id = bridgeIdentity(opts);
  const get = `curl -fsSL ${url} -o ${id.localPath}`;
  const getWin = `curl.exe -fsSL ${url} -o ${id.localPathWindows}`;
  // GilbApp's lines carry none of these: the bridge's own defaults are its port, state folder and label.
  const where = (stateDir: string) => (id.gilbApp ? "" : ` --port ${id.port} --state-dir ${stateDir}`);
  const mac = where(`~/${id.stateDirName}`);
  const win = where(`"$HOME\\${id.stateDirName}"`);
  const named = id.gilbApp ? "" : ` --label ${id.label}`;
  return {
    start: `${get} && node ${id.localPath}${mac}${allow}`,
    install: `${get} && node ${id.localPath} --install${mac}${named}${allow}`,
    code: `node ${id.localPath} --code${mac}`,
    windows: {
      start: `${getWin}; if ($?) { node ${id.localPathWindows}${win}${allow} }`,
      install: `${getWin}; if ($?) { node ${id.localPathWindows} --install${win}${named}${allow} }`,
      code: `node ${id.localPathWindows} --code${win}`,
    },
    identity: id,
  };
}
