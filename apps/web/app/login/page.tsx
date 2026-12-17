import { redirect } from "next/navigation";

import { LoginPage } from "../../components/auth/login-page";
import { getPageSession, safeNextPath } from "../../lib/server/auth-guards";

export default async function LoginRoute({ searchParams }: { searchParams: Promise<{ next?: string | string[]; reason?: string | string[] }> }) {
  const params = await searchParams;
  const next = safeNextPath(Array.isArray(params.next) ? params.next[0] : params.next);
  const reason = Array.isArray(params.reason) ? params.reason[0] : params.reason;

  // 已登录自动跳转由服务端判定（与 /app 页面守卫同源：HttpOnly cookie），
  // 避免客户端 localStorage token 与服务端 cookie 双凭证不一致造成 /login↔/app 死循环。
  const user = await getPageSession();
  const needsAdmin = reason === "admin" || next.startsWith("/admin");
  if (user && !(needsAdmin && !user.is_admin)) {
    redirect(next);
  }

  return <LoginPage nextPath={next} reason={reason} />;
}
