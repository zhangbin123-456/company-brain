// 客户端安全 UUID 生成。
//
// crypto.randomUUID 仅在安全上下文（HTTPS / localhost）可用；纯 HTTP 公网部署
// （如 http://<公网IP>:3000）下调用会抛 TypeError: crypto.randomUUID is not a function。
// 兜底用 crypto.getRandomValues 自建 RFC 4122 v4（非安全上下文同样可用）。
export function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
