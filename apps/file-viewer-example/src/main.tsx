// One entry; the vite mode picks the app: `vite --mode fake` (no network, sample files) or `vite --mode live` (sign in, a GilbPlatform vault).
if (import.meta.env.MODE === "live") {
  void import("./main.live");
} else {
  void import("./main.fake");
}
