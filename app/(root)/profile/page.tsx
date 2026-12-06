import { getDashboardSummary } from "@/features/dashboard/actions/dashboard-actions";
import { ProfileView } from "@/features/settings/components/profile-view";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const summary = await getDashboardSummary();
  return <ProfileView profile={summary.profile} />;
}
