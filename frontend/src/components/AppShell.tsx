import type {ComponentType} from "react";

import {BookOpen, Car, Moon, Person, Persons, PlugConnection, ShieldCheck, Sun, Xmark} from "@gravity-ui/icons";
import {Button, Chip, Tooltip} from "@heroui/react";
import {AppLayout, Segment, Sidebar, useSidebar} from "@heroui-pro/react";
import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {Outlet, useLocation, useNavigate, useNavigationType} from "react-router-dom";

import {USE_MOCKS} from "../api/client";
import {useSectionPath} from "../lib/drilldown";

type NavItem = {href: string; label: string; icon: ComponentType<{className?: string}>};

const NAV: NavItem[] = [
  {href: "/", label: "Дашборд", icon: Car},
  {href: "/managers", label: "Менеджеры", icon: Persons},
  {href: "/regulation", label: "Якоря", icon: BookOpen},
  {href: "/trust", label: "Точность", icon: ShieldCheck},
  {href: "/settings", label: "Подключения", icon: PlugConnection},
];

function isCurrent(href: string, pathname: string) {
  if (href === "/") return ["/", "/compare", "/record"].includes(pathname) || pathname.startsWith("/shifts/") || pathname.startsWith("/visits/");
  if (href === "/regulation") return pathname === "/regulation" || pathname === "/price";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ThemeControl({expanded, dark, onChange}: {expanded: boolean; dark: boolean; onChange: (dark: boolean) => void}) {
  if (!expanded) {
    const label = dark ? "Включить светлую тему" : "Включить тёмную тему";
    const Icon = dark ? Sun : Moon;
    return (
      <Tooltip>
        <Button aria-label={label} className="signal-sidebar-control" isIconOnly variant="ghost" onPress={() => onChange(!dark)}>
          <Icon aria-hidden className="size-4" />
        </Button>
        <Tooltip.Content placement="right">{label}</Tooltip.Content>
      </Tooltip>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 px-2">
      <span aria-hidden className="text-muted text-sm">Тема</span>
      <Segment
        aria-label="Тема сайта"
        className="shrink-0"
        selectedKey={dark ? "dark" : "light"}
        size="sm"
        onSelectionChange={(key) => {
          if (key === "dark" || key === "light") onChange(key === "dark");
        }}
      >
        <Segment.Item aria-label="Светлая тема" id="light"><Sun aria-hidden className="size-4" /></Segment.Item>
        <Segment.Item aria-label="Тёмная тема" id="dark"><Moon aria-hidden className="size-4" /></Segment.Item>
      </Segment>
    </div>
  );
}

function Contents({pathname, mobile = false, dark, onThemeChange}: {
  pathname: string;
  mobile?: boolean;
  dark: boolean;
  onThemeChange: (dark: boolean) => void;
}) {
  const {isOpen, isMobileOpen} = useSidebar();
  const expanded = mobile ? isMobileOpen : isOpen;
  const navigationId = mobile ? "mobile-sidebar-nav" : "desktop-sidebar-nav";
  const toggleLabel = mobile ? "Закрыть меню" : expanded ? "Свернуть меню" : "Развернуть меню";
  const item = (it: NavItem) => {
    const Icon = it.icon;
    return (
      <Sidebar.MenuItem
        key={it.href}
        href={it.href}
        id={mobile ? `mobile-${it.href}` : it.href}
        isCurrent={isCurrent(it.href, pathname)}
        aria-label={it.label}
        textValue={it.label}
      >
        <Sidebar.MenuIcon>
          <Icon className="size-4" />
        </Sidebar.MenuIcon>
        <Sidebar.MenuLabel>{it.label}</Sidebar.MenuLabel>
      </Sidebar.MenuItem>
    );
  };
  return (
    <>
      <Sidebar.Header className="signal-sidebar-row px-3! py-3!">
        <div aria-hidden={!expanded} className="signal-sidebar-brand flex items-center justify-start! gap-2.5!">
          {/* В логотипе есть белые и тёмные элементы: белая плашка держит его читаемым в обеих темах. */}
          <span className="flex h-10 shrink-0 items-center rounded-[10px] bg-white px-2">
            <img alt="SkyNet" className="h-8 w-auto" src={`${import.meta.env.BASE_URL}skynet-logo.svg`} />
          </span>
          <span className="text-muted text-xs leading-tight whitespace-nowrap">
            Разбор продаж
            <br />в СНТ
          </span>
        </div>
        <Tooltip>
          <Sidebar.Trigger
            aria-controls={navigationId}
            aria-expanded={expanded}
            aria-label={toggleLabel}
            className="signal-sidebar-control"
          >
            {mobile ? <Xmark aria-hidden="true" className="size-4" /> : undefined}
          </Sidebar.Trigger>
          <Tooltip.Content placement={expanded ? "bottom" : "right"}>{toggleLabel}</Tooltip.Content>
        </Tooltip>
      </Sidebar.Header>
      <Sidebar.Content className="px-3! pt-2" id={navigationId}>
        <Sidebar.Group>
          <Sidebar.Menu aria-label="Кабинет руководителя">{NAV.map(item)}</Sidebar.Menu>
        </Sidebar.Group>
      </Sidebar.Content>
      <Sidebar.Footer className="px-3!">
        {USE_MOCKS && expanded ? <Chip className="self-start" size="sm" variant="soft">образцы данных без сервера</Chip> : null}
        <ThemeControl dark={dark} expanded={expanded} onChange={onThemeChange} />
        <div
          className={`bg-default flex items-center gap-2.5 rounded-[14px] ${expanded ? "p-2" : "p-0.5"}`}
          title={expanded ? undefined : "Олег Воронцов · Руководитель"}
        >
          <span className="bg-surface text-muted grid size-9 shrink-0 place-items-center rounded-full">
            <Person aria-hidden className="size-4" />
          </span>
          <div className={expanded ? "flex min-w-0 flex-col gap-0.5" : "sr-only"}>
            <span className="text-foreground truncate text-sm font-medium leading-tight">Олег Воронцов</span>
            <span className="text-muted truncate text-xs leading-tight">Руководитель</span>
          </div>
        </div>
      </Sidebar.Footer>
    </>
  );
}

function CabinetContent() {
  const {hash, key, pathname} = useLocation();
  const navigationType = useNavigationType();
  const content = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const previousPath = useRef(pathname);

  useLayoutEffect(() => {
    const nativeRestore = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {window.history.scrollRestoration = nativeRestore;};
  }, []);

  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const samePage = previousPath.current === pathname;
    previousPath.current = pathname;
    const saved = navigationType === "POP" ? positions.current.get(key) : undefined;
    let pending = saved;

    const observer = new ResizeObserver(restore);
    function restore() {
      if (pending == null) return;
      window.scrollTo(0, pending);
      if (window.scrollY >= pending - 1) stopRestoring();
    }
    function stopRestoring() {
      pending = undefined;
      observer.disconnect();
    }
    if (saved != null) {
      restore();
      if (pending != null) observer.observe(element);
    } else if (!hash && !(samePage && navigationType === "REPLACE")) {
      window.scrollTo(0, 0);
    }

    const capture = () => {
      if (pending == null) positions.current.set(key, window.scrollY);
    };
    capture();
    window.addEventListener("scroll", capture, {passive: true});
    window.addEventListener("wheel", stopRestoring, {passive: true});
    window.addEventListener("touchstart", stopRestoring, {passive: true});
    return () => {
      stopRestoring();
      window.removeEventListener("scroll", capture);
      window.removeEventListener("wheel", stopRestoring);
      window.removeEventListener("touchstart", stopRestoring);
    };
  }, [hash, key, navigationType, pathname]);

  return <div ref={content}><Outlet /></div>;
}

export function AppShell() {
  const sectionPath = useSectionPath();
  const navigate = useNavigate();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle("dark", dark);
    el.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  function changeTheme(nextDark: boolean) {
    setDark(nextDark);
    try {
      localStorage.setItem("skynet.theme", nextDark ? "dark" : "light");
    } catch {
      /* без хранилища тема просто не запомнится */
    }
  }

  return (
    <AppLayout
      navigate={(href) => navigate(href)}
      sidebar={
        <>
          <Sidebar className="signal-sidebar" aria-label="Навигация кабинета">
            <Contents dark={dark} pathname={sectionPath} onThemeChange={changeTheme} />
          </Sidebar>
          <Sidebar.Mobile className="signal-sidebar">
            <Contents dark={dark} mobile pathname={sectionPath} onThemeChange={changeTheme} />
          </Sidebar.Mobile>
        </>
      }
      sidebarCollapsible="icon"
    >
      <CabinetContent />
    </AppLayout>
  );
}
