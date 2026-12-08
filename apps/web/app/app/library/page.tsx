import { LibraryPage } from "../../../components/app/platform";
import { requirePageSession } from "../../../lib/server/auth-guards";

export const dynamic = "force-dynamic";

export default async function LibraryRoute() {
  await requirePageSession({ nextPath: "/app/library" });
  return <LibraryPage />;
}
