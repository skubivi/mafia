"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { loadAdminToken } from "../lib/admin";
import { Brand } from "./ui";

export function SiteNavigation() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [admin, setAdmin] = useState(false);
  const inRoom = pathname.startsWith("/host/") || pathname.startsWith("/room/");

  useEffect(() => {
    setAdmin(Boolean(loadAdminToken()));
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    const refresh = () => setAdmin(Boolean(loadAdminToken()));
    window.addEventListener("mafia:admin-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("mafia:admin-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.body.classList.add("nav-open");
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("nav-open");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (inRoom) return null;
  const links = (
    <>
      <Link href="/" aria-current={pathname === "/" ? "page" : undefined}>Главная</Link>
      <Link href="/profile" aria-current={pathname === "/profile" ? "page" : undefined}>Профиль</Link>
      {admin && (
        <Link href="/voice-packs" aria-current={pathname === "/voice-packs" ? "page" : undefined}>
          Войс-паки
        </Link>
      )}
    </>
  );

  return (
    <>
      <header className="site-nav">
        <Link className="site-nav__brand" href="/" aria-label="Тихая ночь — на главную">
          <Brand compact />
        </Link>
        <nav className="site-nav__desktop" aria-label="Основная навигация">{links}</nav>
        <button
          className="nav-burger"
          type="button"
          aria-label="Открыть меню"
          aria-expanded={open}
          aria-controls="mobile-navigation"
          onClick={() => setOpen(true)}
        >
          <i /><i /><i />
        </button>
      </header>
      <div className={`nav-drawer ${open ? "is-open" : ""}`} aria-hidden={!open}>
        <button className="nav-drawer__backdrop" type="button" aria-label="Закрыть меню" onClick={() => setOpen(false)} />
        <nav id="mobile-navigation" className="nav-drawer__panel" aria-label="Мобильная навигация">
          <button className="nav-drawer__close" type="button" onClick={() => setOpen(false)} aria-label="Закрыть меню">×</button>
          <span className="eyebrow">Навигация</span>
          {links}
        </nav>
      </div>
    </>
  );
}
