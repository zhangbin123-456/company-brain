import { ReviewQueuePage } from "../../../components/admin/admin-pages";
import { requirePageSession } from "../../../lib/server/auth-guards";

export const dynamic = "force-dynamic";

export default async function AdminReviewRoute() {
  await requirePageSession({ nextPath: "/admin/review", requireAdmin: true });
  return <ReviewQueuePage />;
}
