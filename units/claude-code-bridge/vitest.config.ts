import { defineConfig } from "vitest/config";

const WINDOWS_RUNNER = process.platform === "win32";
// The default test timeout is a harness wait, not a Value. 5 s is vitest's own default and stays so off Windows. On GitHub's windows-latest runner a
// loaded run (the files run in parallel) makes ordinary tests take 6.5 to 8.6 s, never a hang: "QA scope abuse ... every malformed scope is a 400"
// took 6,529 ms (run 46040544141) and "computer mode: the project is the start folder ..." 8,571 ms (run 46039976800). 15 s is about twice the slowest
// measured; a real hang still fails. Tests that set their own timeout (vi.setConfig or a last argument) are not touched.
const TEST_TIMEOUT_MS = WINDOWS_RUNNER ? 15_000 : 5_000;

// Why the files run one after the other on the Windows runner of CI: the test of the first save of 5 000 files is the evidence for the 240 s limit of a git call
// (it measures how long that save really takes), and it must not share the runner with other test files, which slow it down. The cost: a Windows CI run takes about
// 30 minutes this way (measured parallel: 763 s and 686 s of wall time, with 1927 s and 1673 s of test time summed over the files, so serial is about the sum).
// Everywhere else (and on a developer's Windows machine, where CI is not set) the files run in parallel as before.
const SERIAL_FILES = WINDOWS_RUNNER && Boolean(process.env.CI);

export default defineConfig({
  // globalSetup: one FULL run at a time on this computer; filtered and watch runs take no lock. See the file.
  test: { environment: "node", globals: false, testTimeout: TEST_TIMEOUT_MS, fileParallelism: !SERIAL_FILES, globalSetup: ["./tests/full-run-lock.mjs"] },
});
