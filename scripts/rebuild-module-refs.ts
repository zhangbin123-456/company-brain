/**
 * 运维一次性脚本：为 portfolio_files 中全部 ready 文件重建 moduleReferences 登记（幂等可重跑）。
 *
 * 背景：seed 的审核路径（reviewFile 直接 approve）不登记 module reference；只有管线页入库
 * （completeFileIngestion）才登记。导致 seed 预置的 ready 文件在全局问答
 * （company_knowledge_search）检索中零命中——「全公司」范围提问报"找不到"。
 *
 * 用法（与 seed-demo-data.ts 相同，拷进 api 容器执行）：
 *   docker compose --project-name ff-companybrain-portfolio --env-file deploy/compose/.env \
 *     -f deploy/compose/compose.portfolio.yml \
 *     cp scripts/rebuild-module-refs.ts api:/app/apps/api/rebuild-module-refs.ts
 *   docker compose --project-name ff-companybrain-portfolio --env-file deploy/compose/.env \
 *     -f deploy/compose/compose.portfolio.yml \
 *     exec -T api bun apps/api/rebuild-module-refs.ts --env-file /dev/stdin < deploy/compose/.env
 */
import { readFileSync } from "node:fs";
import { closeIdentityPool, listUsers } from "@ff/identity";
import { closePlatformPool, rebuildFileModuleReferences } from "@ff/platform";
import type { UserContext } from "@ff/contracts";

// 白名单键，只补 process.env 缺失项，绝不覆盖容器/进程已有值。
const ENV_KEYS = [
  "IDENTITY_DATABASE_URL",
  "PLATFORM_DATABASE_URL",
  "RAG_INTERNAL_TOKEN",
  "TRADITIONAL_RAG_HTTP_URL",
  "GRAPH_RAG_HTTP_URL",
] as const;

function resolveEnvFile(): string | undefined {
  const args = process.argv;
  const eqIndex = args.findIndex((arg) => arg.startsWith("--env-file="));
  if (eqIndex >= 0) return args[eqIndex].slice("--env-file=".length);
  const spaceIndex = args.findIndex((arg) => arg === "--env-file");
  if (spaceIndex >= 0 && spaceIndex + 1 < args.length) return args[spaceIndex + 1];
  return undefined;
}

function loadEnvFile(path: string): void {
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!(ENV_KEYS as readonly string[]).includes(key)) continue;
    const value = trimmed.slice(eq + 1).trim();
    if (!value || value.startsWith("CHANGE_ME")) continue;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function main() {
  const envFile = resolveEnvFile();
  if (envFile) {
    loadEnvFile(envFile);
    console.log(`[env] 使用环境文件：${envFile}`);
  }

  const admin = (await listUsers()).find((user) => user.isAdmin);
  if (!admin) throw new Error("找不到管理员账号");

  const ctx: UserContext = {
    userId: admin.id,
    username: admin.username,
    isAdmin: true,
    organizationId: admin.organizationId,
    teamIds: admin.teamIds,
  };

  const result = await rebuildFileModuleReferences(ctx);
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length > 0) {
    console.error(`补登记完成，但有 ${result.failed.length} 个失败（见上方 failed）`);
    process.exitCode = 1;
  } else {
    console.log("补登记完成：全部 ready 文件已可在全局问答中检索。");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeIdentityPool().catch(() => undefined);
    await closePlatformPool().catch(() => undefined);
  });
