import type { LucideIcon } from "lucide-react";
import {
  AudioLines,
  Keyboard,
  LockKeyhole,
  Palette,
  Share2,
  Settings2,
  Shield,
  UserRound,
} from "lucide-react";

export const SETTINGS_SECTIONS = [
  { slug: "general", label: "General", description: "Default model and application preferences.", icon: Settings2 },
  { slug: "personalization", label: "Personalization", description: "Manage persistent memory and response preferences.", icon: UserRound },
  { slug: "voice", label: "Voice", description: "Existing voice and audio tools.", icon: AudioLines },
  { slug: "data-controls", label: "Data and privacy", description: "Export data and review privacy behavior.", icon: LockKeyhole },
  { slug: "account", label: "Account", description: "Account identity and security controls.", icon: Shield },
  { slug: "keyboard", label: "Keyboard and accessibility", description: "Available shortcuts and accessibility behavior.", icon: Keyboard },
  { slug: "appearance", label: "Appearance", description: "Choose light, dark, or system appearance.", icon: Palette },
  { slug: "sharing", label: "Shared links", description: "Manage public conversation links.", icon: Share2 },
] satisfies Array<{ slug: string; label: string; description: string; icon: LucideIcon }>;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["slug"];

export function isSettingsSection(value: string): value is SettingsSection {
  return SETTINGS_SECTIONS.some((section) => section.slug === value);
}
