// The Vue unit's tests drive a component; this gives them the same few verbs over the React one, so they stay
// the same tests. `renderToString` + `app.mount` is a built page's HTML taken over by React.
import { act, createElement } from "react";
import { hydrateRoot, createRoot, type Root } from "react-dom/client";
import { renderToString as reactToString } from "react-dom/server";
import { SectionMenu, type SectionMenuProps } from "../src/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const nextTick = async () => {};

type Emits = Record<string, unknown[][]>;

export function mount(_component: unknown, options: { props: Record<string, unknown>; attachTo?: HTMLElement }) {
  const emits: Emits = {};
  const emit = (name: string) => (value: unknown) => void (emits[name] ??= []).push([value]);
  let props = { ...options.props, onNavigate: emit("navigate"), onOpenChange: emit("open-change") } as unknown as SectionMenuProps;
  const host = (options.attachTo ?? document.body).appendChild(document.createElement("div"));
  const root: Root = createRoot(host);
  act(() => root.render(createElement(SectionMenu, props)));
  return {
    emitted: (name: string) => emits[name],
    setProps: async (next: Record<string, unknown>) => {
      props = { ...props, ...next } as SectionMenuProps;
      await act(async () => root.render(createElement(SectionMenu, props)));
    },
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}
export type VueWrapper = ReturnType<typeof mount>;

export const createSSRApp = (_component: unknown, props: Record<string, unknown>) => {
  let root: Root | undefined;
  const element = () => createElement(SectionMenu, props as unknown as SectionMenuProps);
  return {
    element,
    mount(host: Element) {
      act(() => void (root = hydrateRoot(host, element(), { onRecoverableError: (e) => console.error("hydration", e) })));
    },
    unmount() {
      act(() => root?.unmount());
    },
  };
};
export const renderToString = async (app: ReturnType<typeof createSSRApp>) => reactToString(app.element());
