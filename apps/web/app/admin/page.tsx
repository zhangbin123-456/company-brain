import { AdminOverviewPage } from "../../components/admin/admin-pages";
import { requirePageSession } from "../../lib/server/auth-guards";

export const dynamic = "force-dynamic";

export default async function AdminHome() {
  await requirePageSession({ nextPath: "/admin", requireAdmin: true });
  return <AdminOverviewPage />;
}
