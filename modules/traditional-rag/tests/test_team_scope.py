"""团队维度权限过滤测试：scope SQL 构造、team source 读写权限、创建幂等。

沿用 test_review_state 的 fake connection 模式，不依赖真实 PostgreSQL。
"""

from __future__ import annotations

from typing import Any

import pytest

from traditional_rag.core import search as search_mod
from traditional_rag.core import sources as sources_mod
from traditional_rag.core import structured as structured_mod
from traditional_rag.core.types import UserContext


class FakeCursor:
    def __init__(self, fetchone_result: Any = None, fetchall_result: Any = None) -> None:
        self.executed: list[tuple[str, tuple[Any, ...]]] = []
        self.fetchone_result = fetchone_result
        self.fetchall_result = fetchall_result

    def __enter__(self) -> "FakeCursor":
        return self

    def __exit__(self, *args: Any) -> None:
        pass

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> None:
        self.executed.append((sql, tuple(params)))

    def fetchone(self) -> Any:
        return self.fetchone_result

    def fetchall(self) -> Any:
        return self.fetchall_result or []


class FakeConnection:
    def __init__(self, cursor: FakeCursor) -> None:
        self.cursor_instance = cursor
        self.committed = False

    def __enter__(self) -> "FakeConnection":
        return self

    def __exit__(self, *args: Any) -> None:
        pass

    def cursor(self) -> FakeCursor:
        return self.cursor_instance

    def commit(self) -> None:
        self.committed = True


@pytest.fixture
def admin() -> UserContext:
    return UserContext(user_id="admin-1", username="admin", is_admin=True)


@pytest.fixture
def sales_member() -> UserContext:
    return UserContext(user_id="user-1", username="zhang", is_admin=False, team_ids=("sales",))


@pytest.fixture
def no_team_member() -> UserContext:
    return UserContext(user_id="user-2", username="wang", is_admin=False)


# ---------- 检索 scope 过滤 ----------


def test_team_member_scope_includes_team_filter(sales_member: UserContext) -> None:
    where_sql, values = search_mod.build_scope_filters(sales_member, {})
    assert "s.kind = 'team' AND s.team_id = ANY(%s)" in where_sql
    assert ["sales"] in values


def test_no_team_member_scope_has_empty_team_list(no_team_member: UserContext) -> None:
    where_sql, values = search_mod.build_scope_filters(no_team_member, {})
    assert "s.kind = 'team' AND s.team_id = ANY(%s)" in where_sql
    assert [] in values  # 空团队列表 → ANY 恒 false，不退化


def test_admin_scope_keeps_admin_shortcut(admin: UserContext) -> None:
    where_sql, values = search_mod.build_scope_filters(admin, {})
    assert "%s = true" in where_sql
    assert values[0] is True


def test_structured_scope_includes_team_filter(sales_member: UserContext) -> None:
    where_sql, values = structured_mod._build_scope(sales_member, {})
    assert "s.kind = 'team' AND s.team_id = ANY(%s)" in where_sql


# ---------- 读写权限 ----------


def _source(kind: str, owner: str | None, team_id: str | None = None) -> sources_mod.TraditionalSource:
    return sources_mod.TraditionalSource(
        id="src-1",
        name="test",
        description="",
        kind=kind,
        owner_user_id=owner,
        team_id=team_id,
        created_by="user-1",
        created_at=None,
        updated_at=None,
        archived_at=None,
    )


def test_can_read_team_source_for_member(sales_member: UserContext) -> None:
    assert sources_mod.can_read_source(sales_member, _source("team", None, team_id="sales"))


def test_cannot_read_team_source_for_outsider(sales_member: UserContext) -> None:
    assert not sources_mod.can_read_source(sales_member, _source("team", None, team_id="product"))


def test_admin_can_read_team_source(admin: UserContext) -> None:
    assert sources_mod.can_read_source(admin, _source("team", None, team_id="sales"))


def test_can_manage_team_source_only_admin(admin: UserContext, sales_member: UserContext) -> None:
    source = _source("team", None, team_id="sales")
    assert sources_mod.can_manage_source(admin, source)
    assert not sources_mod.can_manage_source(sales_member, source)


# ---------- 创建 team source ----------


def test_create_team_source_inserts_team_row(monkeypatch: Any) -> None:
    row = {
        "id": "team-sales",
        "name": "team/销售团队",
        "description": "",
        "kind": "team",
        "owner_user_id": None,
        "team_id": "sales",
        "created_by": "system",
        "created_at": None,
        "updated_at": None,
        "archived_at": None,
    }
    cursor = FakeCursor(fetchone_result=row)
    connection = FakeConnection(cursor)
    monkeypatch.setattr(sources_mod, "get_connection", lambda: connection)
    result = sources_mod.create_team_source("sales", "销售团队")
    assert result.id == "team-sales"
    assert result.kind == "team"
    assert result.team_id == "sales"
    sqls = [sql for sql, _ in cursor.executed]
    assert any("INSERT INTO traditional_sources" in sql and "team" in sql for sql in sqls)


def test_create_team_source_uses_stable_id_for_idempotency(monkeypatch: Any) -> None:
    row = {
        "id": "team-sales",
        "name": "team/销售团队",
        "description": "",
        "kind": "team",
        "owner_user_id": None,
        "team_id": "sales",
        "created_by": "system",
        "created_at": None,
        "updated_at": None,
        "archived_at": None,
    }
    cursor = FakeCursor(fetchone_result=row)
    connection = FakeConnection(cursor)
    monkeypatch.setattr(sources_mod, "get_connection", lambda: connection)
    sources_mod.create_team_source("sales", "销售团队")
    sqls = [sql for sql, params in cursor.executed]
    insert_sql = next(sql for sql in sqls if "INSERT INTO traditional_sources" in sql)
    assert "ON CONFLICT" in insert_sql  # 幂等：seed 重复执行不报错
