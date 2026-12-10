"use client";

import { useEffect, useState } from "react";
import { describeApiError, filesApi, type FileRecord } from "../../lib/api";

// 文件预览弹层：LibraryPage（前台文件库）与 ReviewQueuePage（后台审核）共用。
// md/txt/csv/html 等文本类型 → 原始字节渲染；pdf → iframe；docx/xlsx → 解析 chunks。

type PreviewState =
  | { kind: "loading" }
  | { kind: "text"; text: string }
  | { kind: "pdf"; blobUrl: string }
  | { kind: "parsed"; chunks: { index: number; text: string }[] }
  | { kind: "error"; message: string };

const NEEDS_PARSED = /\.(docx|xlsx)$/i;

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
          setState({ kind: "parsed", chunks: body.preview.chunks });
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
          {state.kind === "parsed" ? (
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
