"use client";

import { useEffect, useState } from "react";

type Demo = {
  q: string;
  lib: string;
  libColor: string;
  answer: string;
  cites: { title: string; meta: string }[];
};

const demos: Demo[] = [
  {
    q: "销售部工号 EMP-0101 的张伟，直属上级是谁？",
    lib: "默认知识库",
    libColor: "var(--c-document)",
    answer:
      "赵敏，工号 EMP-0005，职务为销售总监。",
    cites: [
      { title: "《组织架构与汇报关系》v1.0", meta: "EMP-0101 所在行 · 与产品部同名张伟区分" }
    ]
  },
  {
    q: "云海科技在 2026Q2 订单台账中的订单金额合计是多少元？",
    lib: "销售知识库",
    libColor: "var(--c-relation)",
    answer:
      "583,200 元。SO-2026Q2-001 为 233,280 元，SO-2026Q2-002 为 349,920 元。",
    cites: [
      { title: "《2026Q2 订单台账》", meta: "Q2订单!I2:I3 · 两单合计" },
      { title: "《产品报价表》v2.0", meta: "单价核验 · 与订单版本一致" }
    ]
  },
  {
    q: "星澜智能客服本次发布的产品版本和稳定构建是什么？",
    lib: "产品知识库",
    libColor: "var(--c-personal)",
    answer:
      "产品版本为星澜智能客服 v3.2，稳定构建为 v3.2（build 20260615.3）。",
    cites: [
      { title: "《版本发布说明》v3.2", meta: "§1 发布信息" }
    ]
  }
];

export function HeroAnswer() {
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<"ask" | "think" | "answer">("ask");

  useEffect(() => {
    let t1: any, t2: any, t3: any;
    setPhase("ask");
    t1 = setTimeout(() => setPhase("think"), 1100);
    t2 = setTimeout(() => setPhase("answer"), 2100);
    t3 = setTimeout(() => setI((v) => (v + 1) % demos.length), 6200);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [i]);

  const d = demos[i];

  return (
    <div className="hero-card" role="img" aria-label="问公司大脑示例：问题、带依据的答案与来源">
      <div className="hero-card-bar">
        <span className="hero-card-dot" />
        <span className="hero-card-title mono">问公司大脑</span>
        <span className="hero-card-live">
          <span className="live-dot" /> 实时检索
        </span>
      </div>

      <div className="hero-card-body">
        <div className="hero-q">
          <span className="hero-q-avatar">问</span>
          <p key={"q" + i} className="hero-q-text">
            {d.q}
          </p>
        </div>

        {phase === "think" && (
          <div className="hero-think">
            <span className="tdot" />
            <span className="tdot" />
            <span className="tdot" />
            <em>正在跨已建知识库检索并核对依据…</em>
          </div>
        )}

        {phase === "answer" && (
          <div className="hero-a" key={"a" + i}>
            <div className="hero-a-head">
              <span className="hero-a-avatar">答</span>
              <span
                className="hero-a-lib"
                style={{ color: d.libColor, borderColor: d.libColor }}
              >
                命中 · {d.lib}
              </span>
            </div>
            <p className="hero-a-text">{d.answer}</p>
            <div className="hero-cites">
              <span className="hero-cites-label">依据 {d.cites.length} 条</span>
              {d.cites.map((c, k) => (
                <div className="hero-cite" key={k}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6" />
                  </svg>
                  <div>
                    <strong>{c.title}</strong>
                    <span>{c.meta}</span>
                  </div>
                  <span className="hero-cite-open">打开</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="hero-card-foot">
        {demos.map((_, k) => (
          <button
            key={k}
            aria-label={`示例 ${k + 1}`}
            className={k === i ? "hd active" : "hd"}
            onClick={() => setI(k)}
          />
        ))}
      </div>
    </div>
  );
}
