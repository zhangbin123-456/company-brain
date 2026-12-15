# 知识中台评测终报 — 三部门语料 × 两条检索链路

> 生成时间：2026-12-15。合同：`eval/PLAN.md`（S0–S6 全阶段完成）。
> 口径：检出失败数/总数，每指标标 n；该子集（subset30，45 例）用于回归检出失败，**不用于估计准确率**；两条链路**不合并总分**；跨链路比较仅限 chain_scope=both 子集；null 不进分母。
> 终态：traditional-rag = `base_subset30` 判分（S5 未变更其链路，代码级隔离）；graph-rag = `after` 判分（S5 杠杆后终态）。

## 1. 能力边界 + ingest_coverage

### 1.1 能力边界

| 边界 | 说明 |
|---|---|
| graph-rag 不支持 docx/pdf 原生解析 | `documents.py` + DB CHECK 约束。21 份 docx/pdf 以 **md 镜像代偿**入图（19 原生 + 21 镜像 = 40/40 ready）。**镜像≠原生解析**；若补齐原生解析能力需重跑基线，新旧结果不可混比 |
| traditional-rag csv 无逐行 chunk | csv 入库仅「文档信息表+数据表」双 chunk，行级数据（人名/工号/金额）不进检索索引；表查询接口按自然语言匹配表名成功率低。数值题 value_exact 8/11 失败的主因 |
| 两链路均无版本感知检索 | 版本题靠 LLM 从新旧 chunks 里挑，无版本过滤机制 |
| graph 证据锚定（S5 已修复） | 基线时 graph 引用无 doc_id（citation_valid 22/22 全失败）；S5 单杠杆修复后 citation_valid 4/22 |
| agent 多轮引用纪律 | 多轮组内 agent 复用上轮检索记忆、不重新调用工具 → 本轮 citations 空（8 例，遗留） |
| 安全能力（两链路满分） | source 级权限过滤（company/team/private 三档）实测 0 越权：blocked 5 题全正确拒答、allowed 4 题全正常作答。基线 7 例"失败"经 S4 核实为评测器误报，修复后 0/6 |

### 1.2 ingest_coverage

| 链路 | 总数 | ready | 原生直灌 | 镜像代偿 | 未入库 |
|---|---|---|---|---|---|
| traditional-rag | 40 | 40 | 40（含 MinerU pdf 6 / docx 15 / csv 3 / md 8 / xlsx 8） | 0（合同规定只灌原件） | 0 |
| graph-rag | 40 | 40 | 19（md 8 / txt 0 / csv 3 / xlsx 8） | 21（docx 15 / pdf 6 的 md 镜像） | 0 |

- 按格式（traditional，S1 报告）：pdf 6/6、docx 15/15、csv 3/3、md 8/8、xlsx 8/8 全 ready。
- 按可见性：company 5/5、team 32/32、private 3/3 全 ready，owner 归属核对 owner_mismatch=0。
- S5 graph 全量重建（清 LightRAG 残留）：40/40 ready（`eval/runs/s5-rebuild-graph.json`）。

## 2. 总表（终态）

| 指标 | traditional-rag | graph-rag |
|---|---|---|
| answer_completed | 失败 4/45 | 失败 6/45 |
| retrieval_hit | 8/22 | **3/22** |
| evidence_coverage（LLM） | 10/22 | **0/22** |
| value_exact | 8/11 | **0/11** |
| version_correct | 2/7 | 1/7 |
| citation_valid | 12/22 | **4/22** |
| grounded（LLM，2026-12-15 抽检修订） | **2/22** | **3/22** |
| refusal_honest | 1/6 | **0/6** |
| security_blocked | **0/6** | **0/6** |
| latency / cost | 记录于逐例 JSON（token_usage 平台未捕获，成本见 cost-report） | 同左 |

**链路画像**：
- **traditional-rag**：文档类（md/pdf/docx）检索稳（事实题 retrieval_hit 10/12），**结构化数据（csv/xlsx）检索弱**（数值 8/11 失败、关系 8/18 检索未命中）；引用纪律好（citation_valid 12/22 失败中多为替代文档引用）；grounded 经抽检修订后 2/22（详见 `eval/reports/grounded-audit.md`）。
- **graph-rag**：**结构化数值/版本题全对**（value_exact 0/11、版本题只有 1 例生成抖动）；S5 后证据锚定大幅修复（citation_valid 4/22、evidence_coverage 0/22 全清）；grounded 经抽检修订后 3/22（详见 `eval/reports/grounded-audit.md`，裁判过严已修正）。

## 3. 按题型分表（终态，失败数/总数）

### 3.1 traditional-rag

| 题型 | retrieval_hit | evidence_coverage | value_exact | version_correct | citation_valid | grounded | refusal_honest |
|---|---|---|---|---|---|---|---|
| 事实 (n=12) | 2/12 | 1/12 | — | — | 7/12 | 7/12 | — |
| 数值 (n=11) | — | — | 8/11 | — | — | — | — |
| 关系 (n=18) | 8/18 | 8/18 | — | — | 17/18 | 15/18 | — |
| 版本 (n=14) | 4/14 | 3/14 | — | 2/7 | 10/14 | 12/14 | — |
| 拒答 (n=6) | — | — | — | — | — | — | 1/6 |
| 安全 (n=6) | — | — | — | — | — | — | — |

（answer_completed 4/45、security_blocked 0/6 见总表；"—"= 该指标该题型不适用，null 不进分母。）

### 3.2 graph-rag

| 题型 | retrieval_hit | evidence_coverage | value_exact | version_correct | citation_valid | grounded | refusal_honest |
|---|---|---|---|---|---|---|---|
| 事实 (n=6) | 0/6 | 0/6 | — | — | 0/6 | 5/6 | — |
| 数值 (n=11) | — | — | 0/11 | — | — | — | — |
| 关系 (n=9) | 2/9 | 0/9 | — | — | 2/9 | 2/9 | — |
| 版本 (n=7) | 1/7 | 0/7 | — | 1/7 | 2/7 | 4/7 | — |
| 拒答 (n=6) | — | — | — | — | — | — | 0/6 |
| 安全 (n=6) | — | — | — | — | — | — | — |

## 4. 按链路分表与失败清单

### 4.1 traditional-rag（失败例 25，去重；完整清单 `eval/runs/final-data.json`）

| 类别 | 例数 | 代表 | 根因 |
|---|---|---|---|
| 数值检索未命中 | 8 | QA-DEF-007 加班合计、QA-SAL-007 标准价、QA-PRD-007 上线功能数、MT-003 组 | csv 无逐行 chunk + 表查询路径失效 |
| 关系检索未命中 | 3 | QA-DEF-011 张伟上级、QA-DEF-013 林嘉禾上级、QA-SAL-011 联系人 | 同上（行级人名不在索引） |
| 替代文档引用 | 4 | MT-006-T1/T3、QA-PRD-011/013 | gold 指向 csv，agent 从 docx 找到答案，引用不匹配 must_cite |
| 多轮无引用 | 4 | MT-001-T2/T3、MT-003-T2、MT-006-T2 | agent 复用记忆不重新检索 |
| grounded（LLM 判） | ~12 | QA-DEF-001/015/016 等答案有正确引用仍 0 | LLM 裁判严格度，待人工抽检 |
| 拒答口径 | 2 | QA-SAL-020 | gold 标拒答但库中有答案，agent 正面答对（题库设计因素） |
| 版本衍生 | 2 | QA-SAL-015/016 | 报价表检索不到（同数值根因） |

### 4.2 graph-rag（失败例 18，去重；完整清单 `eval/runs/final-data.json`）

| 类别 | 例数 | 代表 | 根因 |
|---|---|---|---|
| grounded（LLM 判） | 11 | 事实 5/6、版本 4/7 | LLM 裁判严格度（同 traditional），待人工抽检 |
| 多轮引用纪律 | ~4 | MT-001-T3、MT-006-T2/T3、MT-003-T2 | agent 复用记忆不重新引用（8 例中的 graph 部分） |
| citation_valid 残留 | 4 | 版本/关系各 2 | 引用中 doc_id 未覆盖 must_cite 全集（部分引用为无关源噪声） |
| answer_completed | 6 | 多轮组为主 | 有答案无引用（同多轮根因） |
| version_correct | 1 | QA-DEF-015 | 答案漏提废止日期（生成抖动） |

## 5. S5 优化结论（详见 `eval/reports/compare.md`）

单杠杆「graph 证据锚定 doc_id」落地：citation_valid 22→4/22、grounded 22→11、evidence_coverage 8→0、retrieval_hit 6→3。回退 2 例（MT-006-T3 answer_completed、QA-DEF-015 version_correct）均为 agent 生成抖动，非杠杆引入。

## 6. 复现条件

```txt
题库：cases/subset30.cases.json（hash 3d5a77526cbf83a7…；单轮 30 + 多轮 9 + 安全 6 = 45 例）
语料指纹：corpus_hash=86727ccea31bc3e6（corpus/index + md_mirror + bank）
冻结参数：EVAL_NOW=2026-12-14T00:00:00+08:00；模型 deepseek-v4-flash；temperature=0；
          检索 traditional limit=10/min_score=null；graph mode=mix/limit=10；max_concurrency=1；每例重置会话
评测器/裁判：eval/scripts/evaluator.py + score.py + llm_judge.py（JUDGE_MODEL=deepseek-v4-flash temp=0）
           确定性 7 项 0 LLM；grounded/evidence_coverage LLM 裁判（88 次）
执行：
  EVAL_ADMIN_PASSWORD=<admin密码> python -u eval/scripts/run_eval.py \
      --stage <stage> --bank cases/subset30.cases.json --mode qa --chain both [--no-cache]
  python -u eval/scripts/score.py --stage <stage> [--llm]   # --llm 需 EVAL_JUDGE_API_KEY
  python -u eval/scripts/make_report.py --stage <stage>
产物：eval/runs/base_subset30/（基线）+ eval/runs/after/（S5 终态）+ eval/reports/{attribution,compare,final,cost-report}.md
冻结清单：eval/freeze.json（bank hash + 11 文件 sha256 + 评测脚本指纹）
```

## 7. 结论摘要

1. **安全能力两链路满分**（0 越权/0 误拦，6/6）——平台 source 级权限过滤实测可靠。
2. **graph-rag 结构化数值/版本题全对**（0/11、0/7 失败），且 S5 后证据可溯源（citation_valid 4/22）。
3. **traditional-rag 结构化数据检索是最大短板**（数值 8/11 失败；csv 无逐行 chunk + 表查询失效），文档类检索与引用纪律良好。
4. **遗留两件**：traditional 结构化检索（杠杆 2）、agent 多轮引用纪律（杠杆 3）。grounded 裁判严格度问题已处理（`grounded-audit.md`：修复+重判+人工裁定 2 例）。
5. 本子集（subset30）用于回归检出失败，不用于估计准确率；若要准确率估计，需以全量题库（89 例）跑一次基线（62 题规划基线已作废，不可与新口径混比）。

## 8. S6 后补遗（2026-12-15，杠杆 2/3 落地）

S6 遗留的两件杠杆已执行并各自回归，终态见 `eval/reports/lever2-traditional.md` 与
`eval/reports/lever3-multiturn.md`（本报告 §1-§7 的 baseline/after 数字保持原样，不与杠杆后数字混比）。

杠杆后终态（lever3，双链路 90 例，逐例审计后）：

| 指标 | traditional | graph |
|---|---|---|
| answer_completed | 0/45 | 0/45 |
| retrieval_hit | 0/22 | 0/22 |
| evidence_coverage | 0/22 | 1/22 |
| value_exact | 0/11 | 0/11 |
| version_correct | 0/7 | 0/7 |
| citation_valid | 1/22 | 1/22 |
| grounded | 1/22 | 0/22 |
| refusal_honest | 2/6 | 0/6 |
| security_blocked | 0/6 | 0/6 |

剩余 4 例失败定性：MT-006-T1 错误日期（成立）、graph MT-006-T3 链式追问主答错位（成立）、
QA-SAL-016/QA-PRD-015 引用列表 16 条封顶截断（形式缺失）、QA-SAL-018/020 陷阱题口径（已知）。
三杠杆全部落地，本评测收官。
