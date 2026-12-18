import asyncio
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from traditional_rag.core.chunks import keyword_search_chunks, list_document_chunks
from traditional_rag.core.errors import TraditionalRagError
from traditional_rag.core.structured import search_structured_rows
from traditional_rag.core.documents import (
    archive_document,
    complete_upload_job,
    create_uploaded_document,
    delete_document,
    delete_document_chunk,
    get_readable_document,
    get_readable_job,
    list_readable_documents,
    list_readable_jobs,
    read_document_file,
    trigger_document_processing,
)
from traditional_rag.core.tables import (
    MAX_RESULT_ROWS,
    build_table_preview,
    build_table_row_chunks,
    list_document_tables,
    list_readable_tables,
    parse_supported_table_document,
    query_tables,
)
from traditional_rag.core.types import UserContext
from traditional_rag.http.auth import require_internal_user
from traditional_rag.http.errors import raise_http_error
from traditional_rag.http.serializers import to_public_chunk, to_public_document, to_public_job, to_public_table

router = APIRouter(prefix="/traditional")


class TableQueryRequest(BaseModel):
    query: str | None = Field(default=None, max_length=500)
    operation: str | None = None
    aggregate: str | None = None
    table_id: str | None = None
    source_id: str | None = None
    document_id: str | None = None
    sheet_name: str | None = None
    column: str | None = None
    group_by: str | None = None
    sort_column: str | None = None
    sort_direction: str | None = None
    filters: list[dict] | None = None
    columns: list[str] | None = None
    limit: int | None = Field(default=None, ge=1, le=200)


class StructuredSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(default=10, ge=1, le=50)
    source_id: str | None = None
    document_id: str | None = None
    table_id: str | None = None
    filters: list[dict] | None = None


class ProcessDocumentRequest(BaseModel):
    chunk_size: int | None = Field(default=None, ge=300, le=1600)
    chunk_overlap: int | None = Field(default=None, ge=0, le=300)


@router.post("/documents", status_code=201)
async def upload_document_route(
    background_tasks: BackgroundTasks,
    source_id: str = Form(...),
    file: UploadFile = File(...),
    chunk_size: int | None = Form(default=None, ge=300, le=1600),
    chunk_overlap: int | None = Form(default=None, ge=0, le=300),
    defer_processing: bool = Form(default=False),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        content = await file.read()
        result = await create_uploaded_document(
            user,
            source_id,
            file.filename or "upload.bin",
            content,
            file.content_type,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )
        # 延迟处理（求职版入库动线）：入库时机由管线页 POST /documents/{id}/process 控制
        if not defer_processing:
            background_tasks.add_task(complete_upload_job, result.job.id)
        return {
            "document": to_public_document(result.document),
            "job": to_public_job(result.job),
        }
    except Exception as error:
        raise_http_error(error)


@router.post("/documents/{document_id}/process")
async def process_document_route(
    document_id: str,
    body: ProcessDocumentRequest,
    background_tasks: BackgroundTasks,
    user: UserContext = Depends(require_internal_user),
) -> dict:
    """管线页入库触发：参数写入 chunk_config 后调度处理，job 进度经 /jobs 轮询。"""
    try:
        job = await trigger_document_processing(user, document_id, body.chunk_size, body.chunk_overlap)
        background_tasks.add_task(complete_upload_job, job.id)
        return {"document_id": document_id, "job": to_public_job(job)}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents")
async def list_documents_route(
    source_id: str | None = Query(default=None),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        documents = await list_readable_documents(user, source_id)
        return {"documents": [to_public_document(document) for document in documents]}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents/{document_id}")
async def get_document_route(document_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        document = await get_readable_document(user, document_id)
        return {"document": to_public_document(document)}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents/{document_id}/file")
async def get_document_file_route(document_id: str, user: UserContext = Depends(require_internal_user)) -> Response:
    """预览/下载文档原始文件（二进制透传，权限同文档读取）。"""
    try:
        content, media_type, filename = await read_document_file(user, document_id)
        disposition = f"inline; filename*=UTF-8''{quote(filename)}"
        return Response(
            content=content,
            media_type=media_type,
            headers={"Content-Disposition": disposition},
        )
    except Exception as error:
        raise_http_error(error)


@router.delete("/documents/{document_id}")
async def delete_document_route(
    document_id: str,
    purge: bool = Query(False, description="true=硬删文档+cascade清 chunks(FR-153 re-ingest 移除);默认软归档"),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        if purge:
            removed = await delete_document(user, document_id)
            return {"deleted": removed, "purged": True}
        document = await archive_document(user, document_id)
        return {"document": to_public_document(document), "archived": True}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents/{document_id}/chunks")
async def list_document_chunks_route(document_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        document = await get_readable_document(user, document_id)
        chunks = list_document_chunks(document.id)
        # CSV/XLSX：行数据在 traditional_tables/_rows；逐行 chunk（杠杆 2）写入后 chunks 非空，
        # tables 结构化载荷始终返回，供平台预览弹层以表格样式渲染。
        if document.file_type in {"csv", "xlsx"}:
            tables = list_readable_tables(user, document.id)
            return {
                "chunks": [to_public_chunk(chunk) for chunk in chunks] if chunks else build_table_row_chunks(tables),
                "tables": build_table_preview(tables),
            }
        if chunks:
            return {"chunks": [to_public_chunk(chunk) for chunk in chunks]}
        return {"chunks": []}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents/{document_id}/preview-table")
async def preview_document_table_route(document_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    """表格文件预览旁路：未解析（process 前）也能看原始内容，不破坏解析审核链。

    - 已解析（traditional_tables 有数据）→ 复用 build_table_preview 返回库数据（与 chunks 路由一致）。
    - 未解析 → 读原始落盘文件，用 parse_supported_table_document 做**纯内存**解析：
      不写 traditional_tables/_rows/chunks、不建 job、不改 document 状态，知识入库 gate 不受影响。
    - 仅 csv/xlsx；行数每表截断 MAX_RESULT_ROWS。响应带 source 标注数据来源（stored/transient）。
    权限与 chunks 路由一致（get_readable_document + source 权限）。
    """
    try:
        document = await get_readable_document(user, document_id)
        if document.file_type not in {"csv", "xlsx"}:
            raise TraditionalRagError("仅表格文件支持即时预览", "invalid_input")
        tables = list_readable_tables(user, document.id)
        if tables:
            return {"tables": build_table_preview(tables), "source": "stored"}
        if not document.storage_path:
            raise TraditionalRagError("文件尚未落盘", "invalid_state")
        parsed_tables = parse_supported_table_document(document.file_type, document.storage_path.split("/"))
        preview: list[dict] = []
        for table_index, table in enumerate(parsed_tables):
            preview.append(
                {
                    "table_id": f"preview-{document.id}-{table_index}",
                    "sheet_name": table.sheet_name,
                    "table_index": table_index,
                    "columns": [column["name"] for column in table.columns],
                    "row_count": len(table.rows),
                    "rows": [
                        {"row_index": row_index, "values": dict(row_values)}
                        for row_index, row_values in enumerate(table.rows[:MAX_RESULT_ROWS])
                    ],
                }
            )
        return {"tables": preview, "source": "transient"}
    except Exception as error:
        raise_http_error(error)


@router.delete("/documents/{document_id}/chunks/{chunk_id}")
async def delete_document_chunk_route(document_id: str, chunk_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    """删除某文档下一个噪声 chunk(真删 traditional_chunks 行)。"""
    try:
        deleted = await delete_document_chunk(user, document_id, chunk_id)
        return {"deleted": deleted, "chunk_id": chunk_id}
    except Exception as error:
        raise_http_error(error)


@router.get("/documents/{document_id}/tables")
async def list_document_tables_route(document_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        tables = await list_document_tables(user, document_id)
        return {"tables": [to_public_table(table) for table in tables]}
    except Exception as error:
        raise_http_error(error)


@router.get("/tables")
async def list_tables_route(
    document_id: str | None = Query(default=None),
    source_id: str | None = Query(default=None),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        if document_id:
            tables = await list_document_tables(user, document_id)
        else:
            tables = list_readable_tables(user, source_id=source_id)
        return {"tables": [to_public_table(table) for table in tables]}
    except Exception as error:
        raise_http_error(error)


@router.post("/tables/query")
async def query_tables_route(body: TableQueryRequest, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        return await query_tables(user, body.model_dump(exclude_none=True))
    except Exception as error:
        raise_http_error(error)


@router.post("/structured/search")
async def structured_search_route(body: StructuredSearchRequest, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        return await asyncio.to_thread(search_structured_rows, user, body.model_dump(exclude_none=True))
    except Exception as error:
        raise_http_error(error)


@router.get("/chunks/search")
async def search_chunks_route(
    q: str = Query(...),
    limit: int = Query(default=10, ge=1, le=50),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        chunks = keyword_search_chunks(user, q, limit=limit)
        return {"chunks": [to_public_chunk(chunk) for chunk in chunks]}
    except Exception as error:
        raise_http_error(error)


@router.get("/jobs")
async def list_jobs_route(
    source_id: str | None = Query(default=None),
    document_id: str | None = Query(default=None),
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        jobs = await list_readable_jobs(user, source_id=source_id, document_id=document_id)
        return {"jobs": [to_public_job(job) for job in jobs]}
    except Exception as error:
        raise_http_error(error)


@router.get("/jobs/{job_id}")
async def get_job_route(job_id: str, user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        job = await get_readable_job(user, job_id)
        return {"job": to_public_job(job)}
    except Exception as error:
        raise_http_error(error)
