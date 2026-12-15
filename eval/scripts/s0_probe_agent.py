# -*- coding: utf-8 -*-
"""S0 探针：agent 会话 QA 入口（graph-rag 链路）+ run 详情结构。用 stdlib，UTF-8 干净。"""
import json
import sys
import urllib.request

API = "http://127.0.0.1:3001"
GW = "http://127.0.0.1:3002"


def req(url, method="GET", token=None, body=None, timeout=240):
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["content-type"] = "application/json"
    if token:
        headers["authorization"] = f"Bearer {token}"
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(r, timeout=timeout) as resp:
        return resp.status, resp.read()


def login(user, pwd):
    status, data = req(f"{API}/auth/login", "POST", body={"username": user, "password": pwd})
    return json.loads(data)["token"]


def stream(token, cid, message):
    body = json.dumps({"message": message}, ensure_ascii=False).encode("utf-8")
    r = urllib.request.Request(f"{GW}/agent/conversations/{cid}/stream", data=body, method="POST",
                               headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
    events = []
    with urllib.request.urlopen(r, timeout=300) as resp:
        ev = None
        for raw in resp:
            line = raw.decode("utf-8").rstrip("\r\n")
            if line.startswith("event: "):
                ev = line[len("event: "):]
            elif line.startswith("data: ") and ev:
                events.append((ev, json.loads(line[len("data: "):])))
                ev = None
    return events


def main():
    token = login("demo_wang", "demo123456")
    print(f"[login] demo_wang token 前缀: {token[:8]}...")
    status, data = req(f"{GW}/agent/conversations", "POST", token, {"active_module": "graph-rag"})
    conv = json.loads(data)["conversation"]
    cid = conv["id"]
    print(f"[conv] graph-rag conversation: id={cid} active_module={conv['active_module']}")

    events = stream(token, cid, "你好")
    kinds = {}
    for ev, payload in events:
        kinds[ev] = kinds.get(ev, 0) + 1
    print(f"[stream] 事件统计: {kinds}")
    for ev, payload in events:
        if ev == "run_started":
            run_id = payload["run_id"]
            print(f"[run] run_id={run_id}")
        if ev == "message_completed":
            print(f"[answer] {payload['message']['content'][:200]}")
    for ev, payload in events:
        if ev == "tool_call_started":
            print(f"[tool] {payload['tool_name']} input={payload['input'][:120]}")
        if ev == "tool_call_finished":
            summary = payload.get("result_summary", "")
            print(f"[tool-result] {payload['tool_name']} status={payload['status']} summary={summary[:200]}")

    status, data = req(f"{GW}/agent/conversations/{cid}?message_limit=5&run_limit=3", "GET", token)
    detail = json.loads(data)
    print(f"[conv-detail] message_source={detail.get('message_source')} messages={len(detail.get('messages') or [])} runs={len(detail.get('runs') or [])}")
    for run in detail.get("runs") or []:
        print(f"[run-detail] id={run.get('id')} status={run.get('status')} keys={sorted(run.keys())}")
        cites = run.get("citations")
        print(f"[citations] {json.dumps(cites, ensure_ascii=False)[:400]}")


if __name__ == "__main__":
    sys.exit(main())
