import Link from "next/link";
import { SiteHeader } from "../components/site/site-header";
import { SiteFooter } from "../components/site/site-footer";
import { HeroAnswer } from "../components/site/hero-answer";
import { Reveal } from "../components/site/reveal";

const flow = [
  { n: 1, t: "上传文件", d: "员工上传资料，选择私有 / 团队 / 全公司三档可见范围" },
  { n: 2, t: "管理员审核", d: "审核内容与权限，通过入库、驳回留原因" },
  { n: 3, t: "提问", d: "多轮追问，答案附原文依据与图谱路径" },
  { n: 4, t: "权限隔离", d: "私有 / 团队 / 全公司三级隔离，换团队即时生效" }
];

const capabilities = [
  {
    k: "01",
    t: "三档权限文件上传",
    d: "文件可选仅自己、团队、全公司可见；团队归属上传时定格，换团队自动失去原团队文件访问。"
  },
  {
    k: "02",
    t: "管理员审核流",
    d: "上传后进入待审核，通过才可检索；驳回附原因，用户可见并可修改后重新上传。"
  },
  {
    k: "03",
    t: "多轮对话问答",
    d: "连续追问保留上下文，答案附 chunk 原文引用与图谱路径，可逐条打开核对。"
  },
  {
    k: "04",
    t: "双链路 RAG 检索",
    d: "传统混合检索（全文 + 向量 + 表格结构化）与知识图谱链路，可切换可对比。"
  }
];

const principles = [
  {
    k: "01",
    t: "一个入口，问遍所有知识",
    d: "员工不必判断答案在哪个库。提出问题，系统自动跨已建知识库检索，复杂的部分留在后台。"
  },
  {
    k: "02",
    t: "每个答案，都带得出处",
    d: "答案附上可打开的来源——原文段落、关系链或知识条目。结论站得住，随时查得到。"
  },
  {
    k: "03",
    t: "前台后台，各司其职",
    d: "前台只为业务消费而生，干净好用；后台承载知识库的建设与运行，管得清、调得动。"
  }
];

export default function Home() {
  return (
    <>
      <SiteHeader />

      {/* HERO */}
      <section className="hero">
        <div className="hero-glow hero-glow-1" aria-hidden />
        <div className="hero-glow hero-glow-2" aria-hidden />
        <div className="wrap wrap-wide hero-grid">
          <div className="hero-left">
            <span className="eyebrow rise" style={{ animationDelay: "0ms" }}>
              企业知识中台
            </span>
            <h1 className="display hero-title rise" style={{ animationDelay: "80ms" }}>
              让企业知识
              <br />
              <span className="hero-accent">可问 · 可信 · 可管</span>
            </h1>
            <p className="hero-sub rise" style={{ animationDelay: "180ms" }}>
              把散落在文档、对话和业务系统里的知识，按场景建成知识库。员工在一个入口提问，
              拿到带依据的答案；管理员看得见知识库怎么建、怎么调、怎么运行——
              <strong>技术藏在背后，留给业务的是确定的结果。</strong>
            </p>
            <div className="hero-cta rise" style={{ animationDelay: "280ms" }}>
              <a href="#capabilities" className="btn btn-primary btn-lg">
                查看核心能力
              </a>
              <Link href="/app" className="btn btn-ghost btn-lg">
                进入知识应用工作台
              </Link>
            </div>
            <div className="hero-trust rise" style={{ animationDelay: "380ms" }}>
              <div>
                <strong>3</strong>
                <span>
                  档权限隔离
                  <br />
                  私有 · 团队 · 全公司
                </span>
              </div>
              <div className="hero-trust-sep" />
              <div>
                <strong>2</strong>
                <span>
                  条 RAG 检索链路
                  <br />
                  传统混合 + 知识图谱
                </span>
              </div>
              <div className="hero-trust-sep" />
              <div>
                <strong>100%</strong>
                <span>
                  答案带来源依据
                  <br />
                  可打开核对
                </span>
              </div>
            </div>
          </div>
          <div className="hero-right rise" style={{ animationDelay: "320ms" }}>
            <HeroAnswer />
          </div>
        </div>
      </section>

      {/* CAPABILITIES */}
      <section className="section section-alt" id="capabilities">
        <div className="wrap wrap-wide">
          <Reveal>
            <span className="eyebrow">四大能力</span>
            <h2 className="display section-title">围绕企业文件问答的完整闭环</h2>
            <p className="section-lead">
              上传、审核、权限、检索——每条链路都真实落地，答案始终带得出处。
            </p>
          </Reveal>
          <div className="appr-grid">
            {capabilities.map((capability, index) => (
              <Reveal key={capability.k} delay={index * 100} className="appr-card card card-pad">
                <span className="appr-k mono">{capability.k}</span>
                <h3>{capability.t}</h3>
                <p>{capability.d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS — timeline */}
      <section className="section section-alt">
        <div className="wrap wrap-wide">
          <Reveal>
            <span className="eyebrow">怎么用</span>
            <h2 className="display section-title">
              四步，从一堆资料到一个能答的知识库
            </h2>
            <p className="section-lead">
              管理员把知识库建起来、挂上线，员工就能直接提问——一条清晰的路径。
            </p>
          </Reveal>
          <Reveal as="div" className="flow">
            <div className="flow-track">
              {flow.map((s) => (
                <div className="flow-step" key={s.n} style={{ ["--fd" as any]: `${s.n * 0.12}s` }}>
                  <span className="flow-num display">{s.n}</span>
                  <h3>{s.t}</h3>
                  <p>{s.d}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* STAGES: application workspace / operations console */}
      <section className="section" id="stages">
        <div className="wrap wrap-wide">
          <Reveal>
            <span className="eyebrow">产品架构</span>
            <h2 className="display section-title">业务应用在前，知识运营在后</h2>
            <p className="section-lead">
              面向员工的是知识应用工作台，面向管理员的是知识运营后台。两端服务不同角色，但共享同一套权限、资料和 RAG 入库链路。
            </p>
          </Reveal>
          <div className="stage-grid">
            <Reveal className="stage-card stage-front">
              <div className="stage-tag">前台 · 员工消费</div>
              <h3 className="display">一处提问，处处有据</h3>
              <p>员工带着问题进来，一个入口问遍所有已审核资料，答案直接给结论并附可打开的来源。导航只有三项：对话 / 文件库 / 设置——没有引擎名、没有参数、没有技术面板。</p>
              <div className="stage-mock stage-mock-front">
                <div className="sm-bar">
                  <span>对话</span>
                  <span>文件库</span>
                  <span>设置</span>
                </div>
                <div className="sm-ask">
                  问点什么…<span className="sm-go">问</span>
                </div>
                <div className="sm-ans">
                  <p>答案直接给结论，并附「依据 3 条」可逐条打开。</p>
                  <div className="sm-cite">▸ 《差旅制度 v3》第 4 条 · 打开原文</div>
                </div>
              </div>
              <Link href="/app" className="btn btn-soft">
                进入知识应用工作台 →
              </Link>
            </Reveal>

            <Reveal delay={120} className="stage-card stage-back">
              <div className="stage-tag stage-tag-back">后台 · 文件审核与权限</div>
              <h3 className="display">审核一条线，权限三档清</h3>
              <p>管理员审核用户上传的资料——通过入库、驳回留原因；用户团队归属一键变更，权限即时生效。</p>
              <div className="stage-mock stage-mock-back">
                <div className="sm-steps">
                  <span className="on">① 待审核</span>
                  <span>② 通过 / 驳回</span>
                  <span>③ 用户管理</span>
                  <span>④ 系统接入</span>
                </div>
                <div className="sm-files">
                  <div>
                    <i className="d-wait" />
                    产品常见问答.md<em>待审核</em>
                  </div>
                  <div>
                    <i className="d-ok" />
                    销售新人培训手册_v1.0.pdf<em>已通过</em>
                  </div>
                  <div>
                    <i className="d-run" />
                    客户与联系人清单.csv<em>已驳回 · 需脱敏</em>
                  </div>
                </div>
                <div className="sm-knobs">
                  <span>可见范围　私有 ●—— 团队 —— 全公司</span>
                  <span>审核动作　通过 / 驳回（必填原因）</span>
                </div>
              </div>
              <Link href="/admin" className="btn btn-soft">
                进入知识运营后台 →
              </Link>
            </Reveal>
          </div>
        </div>
      </section>

      {/* APPROACH / RESEARCH */}
      <section className="section section-alt" id="approach">
        <div className="wrap wrap-wide">
          <Reveal>
            <span className="eyebrow">产品原则</span>
            <h2 className="display section-title">把复杂留给系统，把确定留给业务</h2>
            <p className="section-lead">
              贯穿前台与后台的三条原则，让企业知识真正可问、可信、可管。
            </p>
          </Reveal>
          <div className="appr-grid">
            {principles.map((p, i) => (
              <Reveal key={p.k} delay={i * 100} className="appr-card card card-pad">
                <span className="appr-k mono">{p.k}</span>
                <h3>{p.t}</h3>
                <p>{p.d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="section cta-section">
        <div className="hero-glow cta-glow" aria-hidden />
        <div className="wrap wrap-wide cta-inner">
          <Reveal>
            <h2 className="display cta-title">
              <span>把公司知识沉淀为</span>
              <span>可追问、可溯源、可运营的资产</span>
            </h2>
            <p className="cta-sub">
              从业务提问进入知识应用工作台，由知识运营后台完成资料接收、权限复核、RAG 入库和知识资产治理。
            </p>
            <div className="cta-actions">
              <Link href="/app" className="btn btn-primary btn-lg">
                进入知识应用工作台
              </Link>
              <Link href="/admin" className="btn btn-ghost btn-lg">
                进入知识运营后台
              </Link>
            </div>
          </Reveal>
        </div>
      </section>

      <SiteFooter />
    </>
  );
}
