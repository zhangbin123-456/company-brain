"""审核状态机测试：状态过滤、归位、权限与输入校验。

不依赖真实 PostgreSQL——用 fake connection 记录 SQL 与参数，
断言核心行为（SQL 构造、状态流转、4 张子表 source_id 同步）。
"""

from __future__ import annotations

from typing import Any

import pytest

from traditional_rag.core import documents as documents_mod
from traditional_rag.core import search as search_mod
from traditional_rag.core import structured as structured_mod
from traditional_rag.core.errors import TraditionalRagError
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
def member() -> UserContext:
    return UserContext(user_id="user-1", username="alice", is_admin=False)


# ---------- 检索层状态过滤 ----------


def test_search_scope_excludes_non_ready_documents(member: UserContext) -> None:
    where_sql, _values = search_mod.build_scope_filters(member, {})
    assert "d.status = 'ready'" in where_sql


def test_structured_scope_excludes_non_ready_documents(member: UserContext) -> None:
    where_sql, _values = structured_mod._build_scope(member, {})
    assert "d.status = 'ready'" in where_sql


# ---------- review_document ----------


def _patch_connection(monkeypatch: Any, fetchone_result: Any) -> FakeCursor:
    cursor = FakeCursor(fetchone_result=fetchone_result)
    connection = FakeConnection(cursor)
    monkeypatch.setattr(documents_mod, "get_connection", lambda: connection)
    return cursor


DOC_ROW = {
    "id": "doc-1",
    "document_id": "doc-1",
    "source_id": "src-1",
    "status": "awaiting_review",
    "review_note": None,
}


def test_review_requires_admin(member: UserContext, monkeypatch: Any) -> None:
    _patch_connection(monkeypatch, None)
    with pytest.raises(TraditionalRagError) as excinfo:
        documents_mod.review_document(member, "doc-1", "approve", target_source_id="src-2")
    assert excinfo.value.code == "forbidden"


def test_review_approve_requires_target_source(admin: UserContext, monkeypatch: Any) -> None:
    _patch_connection(monkeypatch, None)
    with pytest.raises(TraditionalRagError) as excinfo:
        documents_mod.review_document(admin, "doc-1", "approve")
    assert excinfo.value.code == "invalid_input"


def test_review_reject_requires_note(admin: UserContext, monkeypatch: Any) -> None:
    _patch_connection(monkeypatch, None)
    with pytest.raises(TraditionalRagError) as excinfo:
        documents_mod.review_document(admin, "doc-1", "reject")
    assert excinfo.value.code == "invalid_input"


def test_review_unknown_action(admin: UserContext, monkeypatch: Any) -> None:
    _patch_connection(monkeypatch, None)
    with pytest.raises(TraditionalRagError) as excinfo:
        documents_mod.review_document(admin, "doc-1", "maybe", note="x")
    assert excinfo.value.code == "invalid_input"


def test_review_approve_moves_source_and_syncs_child_tables(admin: UserContext, monkeypatch: Any) -> None:
    approved_row = dict(DOC_ROW, status="ready", source_id="src-2")
    cursor = _patch_connection(monkeypatch, approved_row)
    result = documents_mod.review_document(admin, "doc-1", "approve", target_source_id="src-2")
    assert result["status"] == "ready"
    assert result["source_id"] == "src-2"
    sqls = [sql for sql, _ in cursor.executed]
    assert any(
        "UPDATE traditional_documents" in sql and "status = 'ready'" in sql for sql in sqls
    )
    for table in (
        "traditional_chunks",
        "traditional_tables",
        "traditional_jobs",
        "traditional_structured_rows",
    ):
        assert any(
            f"UPDATE {table} SET source_id" in sql for sql in sqls
        ), f"缺少 {table} 的 source_id 同步"


def test_review_reject_marks_rejected_with_note(admin: UserContext, monkeypatch: Any) -> None:
    rejected_row = dict(DOC_ROW, status="rejected")
    cursor = _patch_connection(monkeypatch, rejected_row)
    result = documents_mod.review_document(admin, "doc-1", "reject", note="含未脱敏数据")
    assert result["status"] == "rejected"
    sqls = [sql for sql, _ in cursor.executed]
    assert any(
        "status = 'rejected'" in sql and "review_note" in sql for sql in sqls
    )


def test_review_missing_document_raises_not_found(admin: UserContext, monkeypatch: Any) -> None:
    _patch_connection(monkeypatch, None)
    with pytest.raises(TraditionalRagError) as excinfo:
        documents_mod.review_document(admin, "ghost", "approve", target_source_id="src-2")
    assert excinfo.value.code == "not_found"


# ---------- 处理完成写 awaiting_review ----------


def test_mark_text_ready_writes_awaiting_review(monkeypatch: Any) -> None:
    job_row = {
        "id": "job-1",
        "document_id": "doc-1",
        "source_id": "src-1",
        "status": "ready",
        "stage": "embedded",
        "error": None,
        "created_by": "user-1",
        "created_at": None,
        "updated_at": None,
    }
    cursor = _patch_connection(monkeypatch, job_row)
    from traditional_rag.core.documents import TraditionalDocument

    document = TraditionalDocument(
        id="doc-1",
        source_id="src-1",
        original_filename="a.md",
        file_type="markdown",
        status="processing",
        content_hash=None,
        storage_path="x",
        metadata={},
        uploaded_by="user-1",
        created_at=None,
        updated_at=None,
        archived_at=None,
    )
    documents_mod._mark_text_ready("job-1", document, {"chunks": 3}, "embedded")
    sqls = [sql for sql, _ in cursor.executed]
    assert any(
        "UPDATE traditional_documents" in sql and "status = 'awaiting_review'" in sql for sql in sqls
    ), f"document 应写入 awaiting_review，实际 SQL: {sqls}"


# ---------- Review Focus #2：驳回后重传同内容文件 ----------


def test_dedup_skips_rejected_documents(monkeypatch: Any) -> None:
    """驳回/失败状态的文档不参与幂等去重，重传同内容文件走新建路径。"""
    cursor = _patch_connection(monkeypatch, None)
    documents_mod._find_active_document_by_hash("src-1", "hash-abc")
    sqls = [sql for sql, _ in cursor.executed]
    assert sqls, "应执行查询"
    assert "status NOT IN ('rejected', 'failed')" in sqls[0]
