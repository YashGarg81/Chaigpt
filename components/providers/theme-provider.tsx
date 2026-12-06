"use client"

import * as React from "react"

type Theme = "light" | "dark" | "system"
type ResolvedTheme = "light" | "dark"

interface ThemeContextValue {
  theme: Theme
  resolvedTheme: ResolvedTheme
  setTheme: (theme: Theme) => void
}

const ThemeContext = React.createContext<ThemeContextValue | undefined>(undefined)

interface ThemeProviderProps {
  children: React.ReactNode
  attribute?: string
  defaultTheme?: Theme
  enableSystem?: boolean
  disableTransitionOnChange?: boolean
}

const THEME_STORAGE_KEY = "theme"

function subscribeSystemTheme(callback: () => void) {
  const mql = window.matchMedia("(prefers-color-scheme: dark)")
  mql.addEventListener("change", callback)
  return () => mql.removeEventListener("change", callback)
}

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function getServerSystemTheme(): ResolvedTheme {
  return "light"
}

function isValidTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system"
}

/** Reads the persisted theme synchronously (client only); SSR-safe. */
function readStoredTheme(fallback: Theme): Theme {
  if (typeof window === "undefined") return fallback
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isValidTheme(stored) ? stored : fallback
  } catch {
    return fallback
  }
}

function applyThemeClass(resolved: ResolvedTheme, disableTransitionOnChange?: boolean) {
  const root = document.documentElement
  let style: HTMLStyleElement | undefined

  if (disableTransitionOnChange) {
    style = document.createElement("style")
    style.appendChild(
      document.createTextNode(
        "*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}"
      )
    )
    document.head.appendChild(style)
  }

  root.classList.remove("light", "dark")
  root.classList.add(resolved)
  root.style.colorScheme = resolved

  if (style) {
    window.getComputedStyle(document.body)
    requestAnimationFrame(() => style?.remove())
  }
}

/**
 * SSR-safe theme provider.
 *
 * No-flash strategy:
 * 1. A tiny pre-paint inline script (see app/layout.tsx) applies the correct
 *    `light`/`dark` class + `colorScheme` on `<html>` before the browser paints.
 * 2. Persisted theme is read synchronously for initial client state (no
 *    setState-in-effect), matching that pre-paint class.
 * 3. `useEffect` applies the class after render and keeps `system` in sync;
 *    because initial state is already correct there's no transitional flash.
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  enableSystem = true,
  disableTransitionOnChange = false,
}: ThemeProviderProps) {
  // Lazy initializer reads localStorage on first client render (SSR uses fallback).
  const [theme, setThemeState] = React.useState<Theme>(() => readStoredTheme(defaultTheme))
  const systemTheme = React.useSyncExternalStore(
    subscribeSystemTheme,
    getSystemTheme,
    getServerSystemTheme
  )

  const resolvedTheme: ResolvedTheme =
    theme === "system" ? (enableSystem ? systemTheme : "light") : theme

  React.useEffect(() => {
    applyThemeClass(resolvedTheme, disableTransitionOnChange)
  }, [resolvedTheme, disableTransitionOnChange])

  const setTheme = React.useCallback((next: Theme) => {
    setThemeState(next)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // ignore storage errors (private mode, etc.)
    }
  }, [])

  const value = React.useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

/**
 * Returns the current theme state and setter from {@link ThemeProvider}.
 */
export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext)
  if (!ctx) {
    return { theme: "system", resolvedTheme: "light", setTheme: () => {} }
  }
  return ctx
}

/** Storage key + default for the pre-paint theme script. */
export { THEME_STORAGE_KEY }
