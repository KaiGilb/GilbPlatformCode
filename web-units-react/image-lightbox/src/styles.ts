/** The viewer's style sheet. It travels with the viewer, so a page where nothing is opened never loads it. */
export const CSS = `
.gw-box-d{position:fixed;inset:0;width:100vw;max-width:none;height:100vh;height:100dvh;max-height:none;margin:0;padding:0;border:0;overflow:hidden;background:none;color:var(--site-block-on-overlay,#fff);--gw-box-bg:var(--site-block-overlay,#0a0a0a);--gw-box-pill:color-mix(in srgb,var(--gw-box-bg) 62%,transparent);overscroll-behavior:contain;touch-action:none;-webkit-user-select:none;user-select:none;outline:0;font:inherit}
.gw-box-d::backdrop{background:transparent}
.gw-box-d *{box-sizing:border-box}
.gw-box-bg,.gw-box-stage,.gw-box-slide{position:absolute;inset:0}
.gw-box-bg{background:var(--gw-box-bg)}
.gw-box-stage{overflow:hidden}
.gw-box-slide{pointer-events:none}
.gw-box-frame{position:absolute;overflow:hidden;transform-origin:0 0;pointer-events:auto;cursor:zoom-in}
.gw-box-zoomed .gw-box-frame{cursor:grab}
.gw-box-img{position:absolute;left:0;top:0;display:block;width:100%;height:100%;max-width:none;margin:0;transform-origin:0 0;-webkit-user-drag:none}
.gw-box-ui{transition:opacity var(--site-block-motion,200ms)}
.gw-box-idle .gw-box-ui{opacity:0}
.gw-box-btn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:44px;margin:0;padding:0 8px;border:0;border-radius:999px;cursor:pointer;font:inherit;font-size:14px;line-height:1;color:inherit;background:var(--gw-box-pill)}
.gw-box-btn:hover:not(:disabled){background:color-mix(in srgb,currentColor 20%,var(--gw-box-bg))}
.gw-box-btn:disabled{opacity:.4;cursor:default}
.gw-box-btn:focus-visible{outline:2px solid var(--site-block-focus,var(--site-block-accent,#60a5fa));outline-offset:2px}
.gw-box-btn svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8}
.gw-box-close,.gw-box-prev,.gw-box-next,.gw-box-count,.gw-box-foot,.gw-box-note,.gw-box-sr{position:absolute}
.gw-box-close{top:max(env(safe-area-inset-top),10px);right:max(env(safe-area-inset-right),10px)}
.gw-box-prev,.gw-box-next{top:calc(50% - 22px)}
.gw-box-prev{left:max(env(safe-area-inset-left),10px)}
.gw-box-next{right:max(env(safe-area-inset-right),10px)}
.gw-box-count{top:max(env(safe-area-inset-top),10px);left:max(env(safe-area-inset-left),10px);margin:0;padding:0 14px;line-height:44px;font-size:14px;font-variant-numeric:tabular-nums;border-radius:999px;background:var(--gw-box-pill)}
.gw-box-foot{left:max(env(safe-area-inset-left),12px);right:max(env(safe-area-inset-right),12px);bottom:max(env(safe-area-inset-bottom),8px);display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
.gw-box-foot>*{pointer-events:auto}
.gw-box-cap{width:100%;max-width:65ch;max-height:4.5em;overflow:auto;margin:0;text-align:center;font-size:15px;line-height:1.5;overflow-wrap:anywhere;touch-action:pan-y}
.gw-box-tools{display:flex;gap:6px}
.gw-box-note{top:50%;left:50%;transform:translate(-50%,-50%);margin:0;padding:8px 14px;border-radius:999px;font-size:14px;text-align:center;background:var(--gw-box-pill);pointer-events:none}
.gw-box-note:empty,.gw-box-count:empty,.gw-box-cap:empty{display:none}
.gw-box-sr{width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (orientation:landscape) and (max-height:500px){.gw-box-tools{display:none}.gw-box-cap{font-size:13px;max-height:3em}}
@media (pointer:coarse){.gw-box-tools{position:absolute;bottom:100%}.gw-box-tools,.gw-box-d .gw-box-prev,.gw-box-d .gw-box-next{opacity:0;pointer-events:none}.gw-box-tools:focus-within,.gw-box-d .gw-box-prev:focus-visible,.gw-box-d .gw-box-next:focus-visible{opacity:1;pointer-events:auto}}
@media (forced-colors:active){.gw-box-btn,.gw-box-count{border:1px solid}}
@media print{.gw-box-d{display:none}}
`;
