import { AdminPipelinePage } from "../../../components/admin/pipeline-page";
import { requirePageSession } from "../../../lib/server/auth-guards";

export const dynamic = "force-dynamic";

export default async function AdminPipelinesRoute() {
  await requirePageSession({ nextPath: "/admin/pipelines", requireAdmin: true });
  return <AdminPipelinePage />;
}
