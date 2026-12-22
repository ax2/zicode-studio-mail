import { createContext, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "@zicode/studio-sdk";
import { limitPane, paneDefaults as defaults, paneRules as rules, type Pane, type useMailPanePreferences } from "./mail-pane-preferences";
type Sizes = Record<Pane, number>;

const Context = createContext<{
  sizes: Sizes;
  update: (pane: Pane, value: number, save?: boolean) => void;
  reset: () => void;
} | null>(null);

export function MailPaneSizing({ children, preferences }: { children: ReactNode; preferences: ReturnType<typeof useMailPanePreferences> }) {
  return <Context.Provider value={{
    sizes: preferences.value,
    update: (pane, value, save) => preferences.change({ [pane]: limitPane(pane, value) }, save),
    reset: () => preferences.change(defaults),
  }}>{children}</Context.Provider>;
}

export function useMailPaneStyle(pane: Pane): CSSProperties | undefined {
  const sizing = useContext(Context);
  if (!sizing) return;
  const value = sizing.sizes[pane];
  const style = pane === "directory" ? { "--mail-directory-width": `${value}px` }
    : { "--mail-list-share": `${value}fr`, "--mail-reader-share": `${100 - value}fr` };
  return style as CSSProperties;
}

export function ResetMailPaneSizes() {
  const sizing = useContext(Context);
  if (!sizing) return null;
  const pristine = (Object.keys(defaults) as Pane[]).every(key => sizing.sizes[key] === defaults[key]);
  return <button className="ui-button ui-button--sm ui-button--secondary mail-pane-reset" type="button"
    aria-disabled={pristine} onClick={() => { if (!pristine) sizing.reset(); }}>{t("Reset mail pane sizes")}</button>;
}

export function MailSidebarDivider({ target, active }: { target?: HTMLElement; active: boolean }) {
  const sizing = useContext(Context);
  const sidebar = active ? target?.closest<HTMLElement>(".sidebar") : undefined;
  const value = sizing?.sizes.directory;
  useLayoutEffect(() => {
    if (value !== undefined) sidebar?.style.setProperty("--mail-directory-width", `${value}px`);
  }, [sidebar, value]);
  useLayoutEffect(() => () => { sidebar?.style.removeProperty("--mail-directory-width"); }, [sidebar]);
  return sidebar && sizing ? createPortal(<MailPaneDivider pane="directory" controls={target?.id}
    className="mail-sidebar-divider" />, sidebar) : null;
}

export function MailPaneDivider({ pane, controls, className = "" }: { pane: Pane; controls?: string; className?: string }) {
  const sizing = useContext(Context);
  const drag = useRef<{ pointer: number; position: number; first: number; scale: number }>(undefined);
  if (!sizing) return null;
  const rule = rules[pane];
  const value = sizing.sizes[pane];
  const horizontal = pane === "rows";
  const position = (event: { clientX: number; clientY: number }) => horizontal ? event.clientY : event.clientX;
  const cancelDrag = (handle: HTMLHRElement) => {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    if (handle.hasPointerCapture?.(current.pointer)) handle.releasePointerCapture(current.pointer);
    sizing.update(pane, current.first, false);
  };

  return <hr tabIndex={0} aria-orientation={horizontal ? "horizontal" : "vertical"} aria-label={t(rule.label)}
    aria-controls={controls} aria-valuemin={rule.min} aria-valuemax={rule.max} aria-valuenow={value}
    aria-valuetext={pane === "directory" ? `${value} px` : `${value}%`}
    className={`mail-pane-divider ${className}`}
    onBlur={event => cancelDrag(event.currentTarget)}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelDrag(event.currentTarget);
        return;
      }
      const rtl = !horizontal && getComputedStyle(event.currentTarget).direction === "rtl";
      const step = rtl ? -rule.step : rule.step;
      const increase = horizontal ? "ArrowDown" : "ArrowRight";
      const decrease = horizontal ? "ArrowUp" : "ArrowLeft";
      const next = event.key === "Home" ? rule.min : event.key === "End" ? rule.max : event.key === "Enter" ? rule.initial
        : event.key === increase ? value + step : event.key === decrease ? value - step : undefined;
      if (next === undefined || drag.current) return;
      event.preventDefault();
      event.stopPropagation();
      sizing.update(pane, next);
    }}
    onDoubleClick={() => sizing.update(pane, rule.initial)}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      const own = event.currentTarget;
      const box = own.parentElement?.getBoundingClientRect();
      const length = box && (horizontal ? box.height : box.width);
      if (pane !== "directory" && !length) return;
      const rtl = !horizontal && getComputedStyle(own).direction === "rtl";
      const scale = (pane === "directory" ? 1 : 100 / (length ?? 1)) * (rtl ? -1 : 1);
      event.preventDefault();
      own.focus({ preventScroll: true });
      own.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, position: position(event), first: value, scale };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId) return;
      sizing.update(pane, current.first + (position(event) - current.position) * current.scale, false);
    }}
    onPointerUp={event => {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId) return;
      // Compact mode can hide a captured handle before its blur event arrives.
      if (getComputedStyle(event.currentTarget).display === "none") return cancelDrag(event.currentTarget);
      drag.current = undefined;
      const next = current.first + (position(event) - current.position) * current.scale;
      sizing.update(pane, next);
    }}
    onPointerCancel={event => { if (drag.current?.pointer === event.pointerId) cancelDrag(event.currentTarget); }}
    onLostPointerCapture={event => { if (drag.current?.pointer === event.pointerId) cancelDrag(event.currentTarget); }} />;
}
