import { Hono } from 'hono';
import { IdentityError, listTeams, listUsers, updateUserTeam } from '@ff/identity';
import { protectedRoute } from '../lib/route';
import { handleError } from '../lib/errors';
import { toPublicUser } from '../lib/serializers';

// 管理端路由：团队列表与团队变更。
export const adminRouter = new Hono();

// GET /api/teams — 团队公开列表（注册与变更团队下拉使用）。
// identity listTeams() 返回 camelCase（registrationEnabled/isDefault/...），
// 前端 DTO 约定为 snake_case（与 users/files 序列化一致），在此统一映射。
adminRouter.get('/teams', async (c) => {
  try {
    const teams = await listTeams();
    return c.json({
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        organization_id: team.organizationId,
        active: team.active,
        registration_enabled: team.registrationEnabled,
        is_default: team.isDefault,
        sort_order: team.sortOrder,
      })),
    });
  } catch (error) {
    return handleError(c, error, '读取团队列表失败');
  }
});

// GET /api/admin/users — 用户列表（仅管理员）。
adminRouter.get(
  '/admin/users',
  protectedRoute('读取用户列表失败', async (c, ctx) => {
    if (!ctx.isAdmin) {
      return c.json({ error: 'forbidden', message: '仅管理员可查看用户列表' }, 403);
    }
    const users = await listUsers();
    return c.json({ users: users.map(toPublicUser) });
  }),
);

// PUT /api/admin/users/:userId/team — 管理员变更用户团队（替换语义）。
adminRouter.put(
  '/admin/users/:userId/team',
  protectedRoute('变更用户团队失败', async (c, ctx) => {
    if (!ctx.isAdmin) {
      return c.json({ error: 'forbidden', message: '仅管理员可变更用户团队' }, 403);
    }
    const userId = c.req.param('userId');
    if (!userId) {
      throw new IdentityError('userId 路径参数缺失', 'invalid_input');
    }
    const body = await c.req.json().catch(() => {
      throw new IdentityError('请求体必须是有效 JSON', 'invalid_input');
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new IdentityError('请求体必须是 JSON 对象', 'invalid_input');
    }
    const teamId = (body as Record<string, unknown>).teamId;
    if (typeof teamId !== 'string' || !teamId.trim()) {
      throw new IdentityError('teamId 必须是字符串', 'invalid_input');
    }
    const user = await updateUserTeam(userId, teamId.trim());
    return c.json({ user: toPublicUser(user) });
  }),
);
