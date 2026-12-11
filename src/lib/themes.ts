import mistWallpaper from "../assets/themes/mist.webp";
import sakuraWallpaper from "../assets/themes/sakura.webp";
import auroraWallpaper from "../assets/themes/aurora.webp";
import midnightWallpaper from "../assets/themes/midnight.webp";
import type { ThemeMode } from "../types";

export interface ThemeOption {
  id: ThemeMode;
  label: string;
  desc: string;
  isDark: boolean;
  hasWallpaper: boolean;
  swatchBg: string;
  swatchImage?: string;
  swatchAccent: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: "light",
    label: "纯净浅白",
    desc: "经典极简浅色",
    isDark: false,
    hasWallpaper: false,
    swatchBg: "linear-gradient(135deg, #ffffff 0%, #eef2f8 100%)",
    swatchAccent: "#0057c0",
  },
  {
    id: "mist",
    label: "晨雾山峦",
    desc: "远山淡雾浅色",
    isDark: false,
    hasWallpaper: true,
    swatchBg: "#eef4fc",
    swatchImage: mistWallpaper,
    swatchAccent: "#1d6fe8",
  },
  {
    id: "sakura",
    label: "暖阳几何",
    desc: "柔焦暖杏浅色",
    isDark: false,
    hasWallpaper: true,
    swatchBg: "#fdf8f5",
    swatchImage: sakuraWallpaper,
    swatchAccent: "#be185d",
  },
  {
    id: "dark",
    label: "深邃暗夜",
    desc: "经典低眩光深色",
    isDark: true,
    hasWallpaper: false,
    swatchBg: "linear-gradient(135deg, #1a1f2e 0%, #10131a 100%)",
    swatchAccent: "#60a5fa",
  },
  {
    id: "aurora",
    label: "极光天幕",
    desc: "天幕极光深色",
    isDark: true,
    hasWallpaper: true,
    swatchBg: "#0a121e",
    swatchImage: auroraWallpaper,
    swatchAccent: "#2dd4bf",
  },
  {
    id: "midnight",
    label: "暗夜等高线",
    desc: "建筑线纹深色",
    isDark: true,
    hasWallpaper: true,
    swatchBg: "#0e0d19",
    swatchImage: midnightWallpaper,
    swatchAccent: "#c084fc",
  },
];

const VALID_THEMES = new Set<ThemeMode>(THEME_OPTIONS.map((t) => t.id));

export function normalizeTheme(raw?: string | null): ThemeMode {
  if (raw && VALID_THEMES.has(raw as ThemeMode)) {
    return raw as ThemeMode;
  }
  return "light";
}

export function isDarkTheme(theme: ThemeMode): boolean {
  return theme === "dark" || theme === "aurora" || theme === "midnight";
}

export function getThemeOption(theme: ThemeMode): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === theme) ?? THEME_OPTIONS[0];
}
