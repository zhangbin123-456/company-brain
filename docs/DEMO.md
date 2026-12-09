# 10 分钟演示剧本

> 演示目标：一条主线走完「上传 → 审核 → 权限隔离 → 双链路问答」，每步都给出面试讲解钩子。

## 0. 准备（演示前 5 分钟）

```sh
# 起栈（若未运行）
FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/start.sh

# 灌演示数据（幂等；若已跑过，第二遍全部「已存在，跳过」）
docker compose --project-name ff-companybrain-portfolio \
  --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
  cp scripts/seed-demo-data.ts api:/app/apps/api/seed-demo-data.ts
docker compose --project-name ff-companybrain-portfolio \
  --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
  exec -T api bun apps/api/seed-demo-data.ts --env-file /dev/stdin < deploy/compose/.env
```

seed 完成后检查：输出含 2 个 `待审核` 文件（销售线索 / 需求纪要），其余文件已通过。

预置账号：`admin`（你的 ADMIN_PASSWORD）、`demo_zhang` / `demo_li` / `demo_wang`（`demo123456`）。

预置数据要点：

- demo_zhang（销售）：team 档《华东区客户清单.csv》（结构化表格）与《Q3复盘报告》、private 笔记、company《差旅报销制度》、1 个待审线索文件；图谱 2 篇客户档案（启明星科技 / 蓝鲸科技，异步抽取约 1-2 分钟）。
- demo_li（产品）：team 竞品周报、private 笔记、1 个待审需求纪要；图谱 1 篇竞品观察。
- demo_wang（默认团队）：private 笔记、company《新人入职指引》。

## 1. 主线（约 8 分钟）

| 时间 | 动作 | 话术要点 | 面试钩子 |
|---|---|---|---|
| 0:00 | 打开 `http://localhost:3000`，浏览首页四大能力 | 产品闭环：上传、审核、提问、权限 | 首页即架构：前台消费 / 后台治理 |
| 0:40 | 登录 `demo_zhang` → 文件库 | 列表已有 4 个文件，2 个待审（自己传的也标「待审核」） | 为什么上传者本人也检索不到待审文件？（状态过滤覆盖所有路径） |
| 1:20 | 上传一个新文件，选「团队」可见 | 传《销售部-重点客户线索.txt》——seed 已预置该文件，演示时改用任意本地文件即可 | 上传即待审；team 档自动取当前团队 |
| 2:00 | 退出，登录 admin → `/admin/review` | 待审队列：文件名 / 上传者 / 权限 / 预览；**通过**一个、**驳回**一个（填原因「含未脱敏客户联系方式」） | 驳回必填原因；状态机只允许从 awaiting_review 流转 |
| 3:30 | 切回 `demo_zhang` → 文件库 | 被驳回文件显示原因；通过的文件状态变「已通过」并可「就文件提问」 | 驳回可重传；重传同内容文件走新建路径 |
| 4:20 | `/app/ask`，范围「全公司」，链路「传统」 | 问「一线城市住宿报销标准是多少？」→ 答案附《差旅报销制度》chunk 引用，打开核对 | 混合检索（全文+向量）+ 来源面板 |
| 5:10 | 问「华东区续约谈判中的客户有哪些？」 | 命中《华东区客户清单.csv》结构化表格路径 | csv 不走 chunks，走 tables 结构化检索 |
| 5:50 | 连续追问「把按预算排序，并说明下一动作」 | 上下文记忆正确，答案结合 Q3 复盘 | 多轮记忆：LangGraph checkpoint |
| 6:20 | 新建会话，范围「个人资料」，链路「图谱」 | 问「启明星科技的续约情况？」→ 返回实体关系路径证据（启明星科技 → 续约谈判 → 我们） | 双链路证据形态对比：chunk 引用 vs 图谱路径 |
| 7:00 | 登录 `demo_li` | 文件库看不到 demo_zhang 的 private 笔记与 sales 团队文件；问同样的问题检索不到 | 列表与检索双层过滤 |
| 7:40 | admin → `/admin/users` → 把 demo_zhang 变更为产品团队 | 保存后立即生效 | 替换语义（事务 DELETE+INSERT） |
| 8:00 | demo_zhang 重新登录 | sales 团队文件从列表消失、检索不命中；private 文件仍在 | 团队归属上传时定格，换团队即失去访问 |

## 2. 备选展示（时间富余时）

- `demo_wang`（注册未选团队 → 默认团队）：演示注册页团队选填，落在默认团队；上传 team 档文件归属默认团队。
- `/admin/settings`：Embedding / Agent / Rerank / 模块接入状态与探活。
- `/app/settings`：账号归属与三档知识资产计数。
- 运行端到端冒烟：`bun run scripts/smoke-portfolio.ts`（覆盖上传→审核→检索、三档权限、换团队）。

## 3. Cloudflare Tunnel 公网演示

无需公网 IP / 端口转发，一条命令把本机 3000 端口暴露为临时公网域名：

```sh
# 首次：登录（浏览器授权）
cloudflared tunnel login

# 创建一条命名隧道（一次性）
cloudflared tunnel create companybrain-demo

# 配置 DNS（一次性，把域名指向隧道）
cloudflared tunnel route dns companybrain-demo companybrain-demo.your-domain.com

# 启动隧道
cloudflared tunnel run companybrain-demo
# 或用临时快速通道（无需域名，随机 URL，每次重启变化）：
# cloudflared tunnel --url http://localhost:3000
```

注意：

- 演示环境密码为公开的 `demo123456`，仅用于本地演示；公网演示结束立即 `Ctrl+C` 关闭隧道。
- 生产暴露建议改用完整域名 + Cloudflare Access 策略，并把 `ADMIN_PASSWORD` 换成强密码。
- 所有服务端口默认只绑 `127.0.0.1`，公网只经 web:3000 入口进入，不直接暴露数据库。

## 4. 演示常见问题

| 现象 | 处理 |
|---|---|
| 提问检索不到刚通过的文件 | 审核通过后才可检索；确认文件状态为「已通过」，范围选择正确（team 文件用「团队知识」范围） |
| 图谱问题返回空 | 图谱文档异步抽取约 1-2 分钟；`docker compose logs graph-rag` 查看抽取 job |
| 上传 PDF 一直处理失败 | 未配置 `MINERU_API_KEY`（选填）；md/txt/csv/xlsx 不受影响 |
| seed 重复执行 | 幂等：第二遍全部跳过，不会产生重复账号/文件 |
