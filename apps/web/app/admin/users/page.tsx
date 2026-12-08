import { UsersPage } from "../../../components/admin/admin-pages";
import { requirePageSession } from "../../../lib/server/auth-guards";

export const dynamic = "force-dynamic";

export default async function AdminUsersRoute() {
  await requirePageSession({ nextPath: "/admin/users", requireAdmin: true });
  return <UsersPage />;
}
