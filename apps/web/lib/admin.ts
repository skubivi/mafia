"use client";

export const ADMIN_KEY_STORAGE = "mafia:admin-token";

export function loadAdminToken(): string {
  return localStorage.getItem(ADMIN_KEY_STORAGE) ?? "";
}

export function saveAdminToken(token: string): void {
  localStorage.setItem(ADMIN_KEY_STORAGE, token);
  window.dispatchEvent(new Event("mafia:admin-changed"));
}
