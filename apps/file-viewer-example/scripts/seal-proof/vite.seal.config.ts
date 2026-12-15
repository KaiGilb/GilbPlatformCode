// The app's own vite config, plus: no HMR socket, and a log of every request that names __hostile (what a frame sent to the app's address).
import appConfig from "../../vite.config";

const hits: unknown[] = [];
const hitsPlugin = {
  name: "seal-hits",
  configureServer(server: any) {
    server.httpServer?.on("upgrade", (req: any) => {
      if ((req.url ?? "").includes("__hostile")) hits.push({ url: req.url, upgrade: true });
    });
    server.middlewares.use((req: any, res: any, next: () => void) => {
      const u: string = req.url ?? "";
      if (u.includes("/__seal_hits")) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(hits));
        return;
      }
      if (u.includes("__hostile")) {
        hits.push({ url: u, method: req.method, cookie: !!req.headers.cookie, origin: req.headers.origin ?? null, site: req.headers["sec-fetch-site"] ?? null, dest: req.headers["sec-fetch-dest"] ?? null });
        res.statusCode = 200;
        res.setHeader("access-control-allow-origin", "*");
        res.end("hostile-hit");
        return;
      }
      next();
    });
  },
};

// The example app's config is a function of the mode; the proof runs it in the mode `vite` gives a dev server.
const cfg: any = appConfig({ mode: "development", command: "serve", isSsrBuild: false, isPreview: false });
export default {
  ...cfg,
  server: { ...cfg.server, hmr: false },
  plugins: [hitsPlugin, ...cfg.plugins],
};
