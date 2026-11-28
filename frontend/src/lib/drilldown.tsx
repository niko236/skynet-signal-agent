import type {MouseEventHandler} from "react";
import {createPath, Link, type LinkProps, type To, useLocation, useNavigate} from "react-router-dom";

type BackLink = {href: string; label: string};
type DrilldownState = {origin: BackLink; sectionPath: string};

const backLabels: Record<string, string> = {
  "/": "К дашборду",
  "/signals": "К сигналам",
  "/managers": "К менеджерам",
  "/compare": "К сравнению",
  "/record": "К записи",
  "/trust": "К точности",
};

function backLabel(pathname: string) {
  return backLabels[pathname] ?? (
    pathname.startsWith("/shifts/") ? "К выезду" :
    pathname.startsWith("/visits/") ? "К визиту" :
    pathname.startsWith("/managers/") ? "К менеджеру" : "Назад"
  );
}

function useDrilldownState(label?: string): DrilldownState {
  const location = useLocation();
  return {
    origin: {href: createPath(location), label: label ?? backLabel(location.pathname)},
    sectionPath: (location.state as Partial<DrilldownState> | null)?.sectionPath ?? location.pathname,
  };
}

export function useSectionPath() {
  const {pathname, state} = useLocation();
  return (state as Partial<DrilldownState> | null)?.sectionPath ?? pathname;
}

export function DrilldownLink({returnLabel, ...props}: Omit<LinkProps, "state" | "replace"> & {returnLabel?: string}) {
  const state = useDrilldownState(returnLabel);
  return <Link {...props} state={state} />;
}

export function useDrilldown() {
  const navigate = useNavigate();
  const state = useDrilldownState();
  return (to: To) => navigate(to, {state});
}

export function useBackLink(fallback?: BackLink): (BackLink & {onClick?: MouseEventHandler<HTMLAnchorElement>}) | undefined {
  const {state} = useLocation();
  const navigate = useNavigate();
  const origin = (state as Partial<DrilldownState> | null)?.origin;
  if (!origin || !fallback) return fallback;

  // Native Back restores the source entry, including filters and open panels.
  const onClick: MouseEventHandler<HTMLAnchorElement> = (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(-1);
  };
  return {...origin, onClick};
}
