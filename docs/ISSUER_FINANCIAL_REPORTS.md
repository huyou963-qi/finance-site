# 外国发行人及仅披露年报的美股财报

个股基本面通过原有查询读取 `mds.issuer_financial_report`。SEC Company Facts 提供标准化 US-GAAP 和 IFRS 事实。按发行人 CIK 存储，每份版本保存真实起止日、报告频率、申报日、accession、币种及准则。查询保留每个频率及期末的最新版本，旧版本可追溯。

年度采用 20-F、40-F 或已核验的 10-K。6-K 按实际持续期区分单季和半年，已登记的 10-Q 发行人也可补入单季。余额和利润表使用当前申报的同币种、同准则、同财期事实。现金流优先使用单季原值；只有当前累计值和截至上一季末的累计值同始期、同币种、同准则、同标签，且此前的最新版本数值唯一时，才计算差额。没有可比前期的累计现金流仍按原披露频率处理。

原文结构化回补只读取同 CIK、无分部维度、标准分类体系的唯一 XBRL instance。6-K 的无标签 HTML 附件须核对报告期、原币、单位及合并口径后，才可以现有 JSONL 导入脚本补录。涉及累计差额的回填应同时保留两期原始附件的出处。经过复核、明确披露合并资产负债表和单季利润表的 6-K，如果缺少可核验的单季现金流，可使用 `--reviewed-partial` 导入已披露的项目，页面会标明缺口。报表保留原币及原始申报链接，ADR 每股口径、倍数和行业加总沿用现有计算链路。

报表复用同一期原币金额计算自由现金流、毛利率、营业利润率和归母净利率。自由现金流需要经营现金流和资本开支。利润率需要正营收及相应利润科目，合并净利润不替代归母净利润。个股 API 的 `metrics` 返回这些派生值，`fields` 保留申报原值。缺少输入时保留空值。

专项核验只补对应申报的合并现金流量表现金支出。阿里巴巴 FY2026 的资本开支含购置土地使用权、物业及设备。丰田 FY2026 的资本开支为固定资产和供出租设备两项现金支出之和。两个口径均按站内经营现金流减现金资本开支计算，可能与公司披露的自定义自由现金流不同。

[阿里巴巴 FY2026 20-F](https://www.sec.gov/Archives/edgar/data/1577552/000119312526231755/baba-20260331.htm) · [丰田 FY2026 合并现金流量表](https://www.sec.gov/Archives/edgar/data/1094517/000119312526264811/R6.htm)

概览与三张报表共用报告频率、原币与日期区间的选择。概览摘要采用区间末期，图表和明细都受同一筛选约束。三张表的同比按起止日期匹配同币种的上年同期，利润率比较百分点。滚动指标要求连续披露的四季或两个半年。分红或回购缺一项时只展示已披露的单项，股东回报合计和覆盖率留空。净负债要求现金、短期投资及对应准则下的债务分项，明确披露的零参与计算。

历史估值已接入丰田 TM。采用 FY2022 起经核对的 20-F 稀释每股收益和归母每股净资产，申报次日开始采用对应年报。每份 ADS 对应 10 股普通股，用日元兑美元的 [FRED DEXJPUS](https://fred.stlouisfed.org/series/DEXJPUS) 兑换当日证券收盘价，最多使用过去七个自然日的汇率。尚未核实股份口径的标的继续留空。新的拆股事件须重新核对该序列。

[丰田 FY2022 每股口径](https://www.sec.gov/Archives/edgar/data/1094517/000119312522179197/R35.htm) · [丰田 FY2026 每股口径](https://www.sec.gov/Archives/edgar/data/1094517/000119312526264811/R38.htm)

经逐笔核验的现金购置分项记录于 `issuerCapexEvidence.ts`。该批回补包括固定资产与无形资产的同表现金购置科目，以及丰田自 FY2022 起同一口径的两条设备购置现金流。与数据库的申报时间、报告区间、准则、原币和经营现金流全部匹配才补写。可先运行 `node --env-file=.env.local --import tsx scripts/equity/backfill-verified-issuer-capex.ts` 预览，增加 `--apply` 写入。

`scripts/equity/prepare-issuer-statement-details.ts` 可用本地 SEC 归档和生产版期键生成缺失科目的 JSONL 补丁。历史补充按 CIK、accession、报告起止时间、准则、币种和申报日精确匹配，并仅为缺失字段补值。

## 历史回填

准备输入包括最新 SEC companyfacts.zip、香港库中未有季度快照的 `symbol,cik` CSV，以及同一目录的 Nasdaq Trader 两份证券目录和 `sec-tickers.json`。开发机运行：

```bash
node --import tsx scripts/equity/prepare-issuer-reports.ts companyfacts.zip remaining.csv listing-directory issuer-reports.jsonl 2026-11-29
```

使用生成的审计文件检查范围与异常，给包计算 SHA-256。服务器在部署 migration 后按现有日批互斥锁导入候选小批，校验生产 CIK 再入库：

```bash
node --env-file=.env.local --import tsx scripts/equity/import-issuer-reports.ts issuer-reports.jsonl
node --env-file=.env.local --import tsx scripts/equity/import-issuer-reports.ts issuer-reports.jsonl --apply
```

同一包重复导入应报告 `changed=0`。大归档留在开发机，CI 部署只运行迁移。常规日批从 SEC 日索引发现已登记发行人的相应表单，按 accession 持久化重试，优先读 Company Facts，并用申报原文的结构化 instance 兜底。有新来源时可单独复核此前未结构化的附件。

个股接口可供后续 MCP 复用，输入为证券代码，回传财期、币种、标准化科目和 SEC 链接。本次沿用现有个股访问路径，MCP 查询的适配留待确定原币和频率的工具合同。

[SEC EDGAR API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
