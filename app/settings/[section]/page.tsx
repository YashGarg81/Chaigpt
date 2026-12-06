import { notFound, redirect } from "next/navigation";
import { isSettingsSection } from "@/features/settings/sections";
import { SettingsSectionView } from "@/features/settings/components/settings-section-view";
import { SharedLinksView } from "@/features/settings/components/shared-links-view";

export const dynamic = "force-dynamic";

export default async function SettingsSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section === "profile") redirect("/profile");
  if (!isSettingsSection(section)) notFound();
  if (section === "sharing") return <SharedLinksView />;
  return <SettingsSectionView section={section} />;
}
