"use client";

import { useEffect, useState } from "react";
import { describeApiError, filesApi, type FileRecord } from "../../lib/api";

// 文件预览弹层：LibraryPage（前台文件库）与 ReviewQueuePage（后台审核）共用。
// md/txt/html 等文本类型 → 原始字节渲染；pdf → iframe；
// docx → 解析片段；csv/xlsx → 解析表格样式渲染。

type PreviewTable = {
  table_id: string;
  sheet_name: string | null;
  table_index: number;
  columns: string[];
  row_count: number;
  rows: { row_index: number; values: Record<string, unknown> }[];
};

type PreviewState =
  | { kind: "loading" }
  | { kind: "text"; text: string }
  | { kind: "pdf"; blobUrl: string }
  | { kind: "parsed"; chunks: { index: number; text: string }[]; tables?: PreviewTable[] }
  | { kind: "error"; message: string };

// docx 走解析片段；csv/xlsx 走解析表格（模块返回 tables 结构）。
const NEEDS_PARSED = /\.(docx|xlsx|csv)$/i;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function FilePreviewModal({
  file,
  token,
  onClose,
}: {
  file: FileRecord;
  token: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<PreviewState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function load() {
      try {
        if (NEEDS_PARSED.test(file.name)) {
          const body = await filesApi.previewParsed(token, file.id);
          if (cancelled) return;
          setState({ kind: "parsed", chunks: body.preview.chunks, tables: body.preview.tables });
          return;
        }
        const result = await filesApi.preview(token, file.id);
        if (cancelled) return;
        if (result.text !== null) {
          setState({ kind: "text", text: result.text });
        } else if (result.blob) {
          objectUrl = URL.createObjectURL(result.blob);
          setState({ kind: "pdf", blobUrl: objectUrl });
        } else {
          setState({ kind: "error", message: "文件内容为空" });
        }
      } catch (error) {
        if (!cancelled) setState({ kind: "error", message: describeApiError(error) });
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, file.name, token]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="admin-preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${file.name}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="admin-preview-sheet">
        <header>
          <div>
            <span>文件预览</span>
            <h2>{file.name}</h2>
          </div>
          <button type="button" onClick={onClose}>关闭</button>
        </header>
        <div className="admin-preview-body">
          {state.kind === "loading" ? <p className="admin-preview-state">正在读取文件...</p> : null}
          {state.kind === "error" ? <p className="admin-preview-state error">{state.message}</p> : null}
          {state.kind === "text" ? (
            <pre className="file-preview-text">{state.text}</pre>
          ) : null}
          {state.kind === "pdf" ? (
            <iframe className="admin-pdf-preview" src={state.blobUrl} title={file.name} />
          ) : null}
          {state.kind === "parsed" && state.tables && state.tables.length > 0 ? (
            <div className="file-preview-parsed">
              <p className="file-preview-parsed-note">已解析内容（表格预览）</p>
              {state.tables.map((table) => {
                const columns = table.columns.length > 0
                  ? table.columns
                  : (table.rows[0] ? Object.keys(table.rows[0].values) : []);
                return (
                  <section key={table.table_id} className="file-preview-table">
                    <h3>
                      表格 {table.table_index + 1}
                      {table.sheet_name ? ` · ${table.sheet_name}` : ""}
                      <span className="file-preview-table-count">
                        {table.rows.length}/{table.row_count} 行
                      </span>
                    </h3>
                    <div className="file-preview-table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th className="file-preview-row-num">#</th>
                            {columns.map((column) => <th key={column}>{column}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {table.rows.map((row) => (
                            <tr key={row.row_index}>
                              <td className="file-preview-row-num">{row.row_index + 1}</td>
                              {columns.map((column) => (
                                <td key={column}>{formatCell(row.values[column])}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
            </div>
          ) : null}
          {state.kind === "parsed" && (!state.tables || state.tables.length === 0) ? (
            <div className="file-preview-parsed">
              <p className="file-preview-parsed-note">已解析内容（按片段展示）</p>
              {state.chunks.length === 0 ? <p className="admin-preview-state">暂无解析内容</p> : null}
              {state.chunks.map((chunk) => (
                <article key={chunk.index}>
                  <span>片段 {chunk.index + 1}</span>
                  <p>{chunk.text}</p>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
