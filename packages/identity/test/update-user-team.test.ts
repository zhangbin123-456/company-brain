import { afterEach, describe, expect, test } from 'bun:test';
import { IdentityError, listUsers, setIdentityPoolForTesting, updateUserTeam } from '../src/index';

type ExecutedStatement = { sql: string; params: unknown[] };

type FakePoolOptions = {
  teamExists?: boolean;
  userRow?: Record<string, unknown> | null;
  listUserRows?: Record<string, unknown>[];
};

function buildUserRow(teamIds: string[]): Record<string, unknown> {
  return {
    id: 'user-1',
    username: 'demo_zhang',
    is_admin: false,
    created_at: new Date('2026-01-01T00:00:00Z'),
    organization_count: 1,
    organization_id: 'org_companybrain',
    team_ids: teamIds,
  };
}

function createFakePool(options: FakePoolOptions = {}) {
  const teamExists = options.teamExists ?? true;
  const userRow = options.userRow === undefined ? buildUserRow(['product']) : options.userRow;
  const listUserRows = options.listUserRows;

  const executed: ExecutedStatement[] = [];
  const client = {
    query: async (
      sql: string,
      params: unknown[] = [],
    ): Promise<{ rows: any[]; rowCount: number }> => {
      executed.push({ sql, params });
      if (/^\s*BEGIN\b/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/^\s*COMMIT\b/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/^\s*ROLLBACK\b/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/FROM teams/i.test(sql) && /FOR SHARE/i.test(sql)) {
        return { rows: teamExists ? [{ id: params[0] }] : [], rowCount: teamExists ? 1 : 0 };
      }
      if (/DELETE FROM user_team_memberships/i.test(sql)) return { rows: [], rowCount: 1 };
      if (/INSERT INTO user_team_memberships/i.test(sql)) return { rows: [], rowCount: 1 };
      if (/FROM users u/i.test(sql) && /ORDER BY u\.created_at/i.test(sql)) {
        return { rows: listUserRows ?? [], rowCount: (listUserRows ?? []).length };
      }
      if (/GROUP BY u\.id/i.test(sql)) {
        return { rows: userRow ? [userRow] : [], rowCount: userRow ? 1 : 0 };
      }
      throw new Error(`fake pool 未预期 SQL: ${sql}`);
    },
    release: () => {},
  };
  const pool = {
    query: client.query,
    connect: async () => client,
    end: async () => {},
  };
  return { pool, executed };
}

describe('updateUserTeam', () => {
  afterEach(() => {
    setIdentityPoolForTesting(undefined);
  });

  test('替换语义：调用后旧 membership 被 DELETE 且新 membership 被 INSERT', async () => {
    const fake = createFakePool();
    setIdentityPoolForTesting(fake.pool as never);

    await updateUserTeam('user-1', 'product');

    const deletes = fake.executed.filter((s) => /DELETE FROM user_team_memberships/i.test(s.sql));
    expect(deletes).toHaveLength(1);
    expect(deletes[0].params).toEqual(['user-1']);

    const inserts = fake.executed.filter((s) => /INSERT INTO user_team_memberships/i.test(s.sql));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].params).toEqual(['user-1', 'product']);
  });

  test('目标团队不存在时抛 IdentityError 且 code 为 team_not_found，不写 membership', async () => {
    const fake = createFakePool({ teamExists: false });
    setIdentityPoolForTesting(fake.pool as never);

    let caught: unknown;
    try {
      await updateUserTeam('user-1', 'ghost-team');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(IdentityError);
    expect((caught as IdentityError).code).toBe('team_not_found');
    expect(fake.executed.some((s) => /DELETE FROM user_team_memberships/i.test(s.sql))).toBe(false);
    expect(fake.executed.some((s) => /INSERT INTO user_team_memberships/i.test(s.sql))).toBe(false);
  });

  test('返回的 IdentityUser.teamIds 只含新团队', async () => {
    const fake = createFakePool({ userRow: buildUserRow(['product']) });
    setIdentityPoolForTesting(fake.pool as never);

    const user = await updateUserTeam('user-1', 'product');

    expect(user.id).toBe('user-1');
    expect(user.teamIds).toEqual(['product']);
  });

  test('用户不存在时抛 IdentityError 且 code 为 not_found', async () => {
    const fake = createFakePool({ userRow: null });
    setIdentityPoolForTesting(fake.pool as never);

    let caught: unknown;
    try {
      await updateUserTeam('ghost-user', 'product');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(IdentityError);
    expect((caught as IdentityError).code).toBe('not_found');
  });
});

describe('listUsers', () => {
  afterEach(() => {
    setIdentityPoolForTesting(undefined);
  });

  test('返回全部用户的归属映射（id/username/isAdmin/teamIds）', async () => {
    const fake = createFakePool({
      listUserRows: [
        buildUserRow(['sales']),
        { ...buildUserRow(['product']), id: 'user-2', username: 'demo_li', is_admin: true },
      ],
    });
    setIdentityPoolForTesting(fake.pool as never);

    const users = await listUsers();

    expect(users).toHaveLength(2);
    expect(users[0].username).toBe('demo_zhang');
    expect(users[0].teamIds).toEqual(['sales']);
    expect(users[1].username).toBe('demo_li');
    expect(users[1].isAdmin).toBe(true);
    expect(users[1].teamIds).toEqual(['product']);
  });
});
