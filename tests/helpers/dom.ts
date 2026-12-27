/**
 * Maintained DOM test harness (jsdom).
 *
 * Import this module BEFORE any React/component module so the globals exist when
 * the component graph is evaluated. It is a DOM implementation, not a real
 * browser: there is no layout engine, no network and no browser binary. The
 * suites that use it are labelled "DOM" in evidence, never "browser E2E".
 */
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ReactElement } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true
});

const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
g.HTMLElement = dom.window.HTMLElement;
g.HTMLInputElement = dom.window.HTMLInputElement;
g.Node = dom.window.Node;
g.NodeFilter = dom.window.NodeFilter;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.KeyboardEvent = dom.window.KeyboardEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.IS_REACT_ACT_ENVIRONMENT = true;
g.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
dom.window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => undefined,
  removeListener: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => false
})) as typeof dom.window.matchMedia;

export interface Rendered {
  container: HTMLElement;
  root: Root;
  unmount: () => Promise<void>;
}

export async function render(element: ReactElement): Promise<Rendered> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    root,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    }
  };
}

/** Let mocked fetches and their state updates settle inside act(). */
export async function settle(times = 4): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

export function byText(container: HTMLElement, text: string): HTMLElement | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT);
  let node = walker.currentNode as HTMLElement | null;
  while (node) {
    if (node.childElementCount === 0 && node.textContent?.trim() === text) return node;
    node = walker.nextNode() as HTMLElement | null;
  }
  return null;
}

export function buttonByName(container: HTMLElement, name: string): HTMLButtonElement | null {
  const buttons = Array.from(container.querySelectorAll("button"));
  return (
    (buttons.find(
      (button) => button.getAttribute("aria-label") === name || button.textContent?.trim() === name
    ) as HTMLButtonElement) || null
  );
}

export async function click(el: Element): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

export async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export type RouteResult = { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

/**
 * Installs a recording fetch mock. `route` receives the URL and init and returns
 * a JSON body (or a promise). Returns the call log plus a restore function.
 */
export function mockFetch(route: (url: string, init: FetchInit) => RouteResult): {
  calls: FetchCall[];
  restore: () => void;
} {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init.method || "GET").toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init.headers || {}).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    calls.push({ url, method, headers, body: typeof init.body === "string" ? init.body : null });
    const result = await route(url, { method, headers, body: init.body });
    const status = result.status ?? 200;
    return new Response(JSON.stringify(result.body), {
      status,
      headers: { "Content-Type": "application/json" }
    });
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    }
  };
}

export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body: BodyInit | null | undefined;
}

export { dom };
