export const sectionPaths = ["overview", "support", "privacy", "terms"] as const;
export type Section = (typeof sectionPaths)[number];

type SectionCopy = { title: string; paragraphs: string[] };

export const supportEmail = "qcb963@gmail.com";

export const pluginPageCopy = {
  zh: {
    navigation: "GekkoTech Pro 信息",
    emailLabel: "联系支持",
    labels: { overview: "产品介绍", support: "支持", privacy: "隐私政策", terms: "使用条款" },
    sections: {
      overview: {
        title: "GekkoTech Pro",
        paragraphs: [
          "在 ChatGPT 和 Codex 中研究美股与美国宏观经济。连接现有 GekkoTech Pro 账号后，可查找证券、查询季度财报和宏观指标、定位图表，并读取已开放的经济预测摘要。",
          "结果按工具提供数据日期、单位及覆盖范围。你可以按需授予个人权限，用于读取本人保存的研究内容、添加自选股或另存股票数据模板。",
        ],
      },
      support: {
        title: "GekkoTech Pro 支持",
        paragraphs: [
          "如需协助连接账号、报告数据问题或提交隐私请求，请通过下方邮箱联系 GekkoTech 支持。",
          "如涉及工具结果，请提供问题出现的时间、请求类型，以及可公开分享的证券代码或指标。请勿发送密码、验证码或访问令牌。",
        ],
      },
      privacy: {
        title: "GekkoTech Pro 隐私政策",
        paragraphs: [
          "本政策适用于你通过 ChatGPT 或 Codex 使用 GekkoTech Pro 时，GekkoTech 对个人数据的处理。GekkoTech 使用账号标识、会员权益、授权客户端及权限范围确认访问资格。所提交的证券、指标、日期及其他参数用于执行请求。按账号记录调用时间、并发占用及月度总用量，用于限流和额度管理。",
          "如果你额外授予个人权限，GekkoTech 可按请求读取自选股、股票数据模板、宏观模板、策略或已完成的报告，或将你明确要求添加的自选股和另存的股票数据模板写入你的账号。基础研究权限无需这些额外授权。",
          "查询结果发送给你发起请求的 ChatGPT 或 Codex 客户端。运营维护所需的记录由授权人员及提供托管、备份或邮件服务的服务方处理。当你请求生成图表或事件包时，服务端会生成临时文件，任何持有链接的人在 24 小时有效期内可访问文件。",
          "OAuth 授权的有效期为 30 天。到期或撤销会停止该授权继续使用，授权和用量记录可继续保留用于运营和审计。用于短时限流的调用记录在过期且没有活跃调用后，随后续调用清理。服务会按备份轮转机制保留备份副本。",
          "你可以在 GekkoTech 的 AI 数据连接设置中撤销授权。你也可以通过支持邮箱申请访问、更正或删除个人数据，或申请关闭账号。关闭账号会结束登录会话，账号记录的删除由支持渠道另行处理。",
        ],
      },
      terms: {
        title: "GekkoTech Pro 使用条款",
        paragraphs: [
          "本条款适用于你通过 ChatGPT 或 Codex 使用 GekkoTech Pro。使用该插件需要有效的 GekkoTech 账号和相应权益。可使用的工具、数据和个人功能取决于账号的权限与额度。插件提供研究工具，不执行交易、收取付款或开通会员。",
          "市场数据、财报和统计指标可能存在延迟、修订或覆盖差异。预测是模型估计。请在使用结果作出决策前核对日期、单位和原始披露，并依据适用的数据来源条款使用数据。",
          "请保护账号与访问凭据，仅访问你有权使用的数据，并遵守适用法律、数据许可与平台的使用规则。如发现错误或遇到访问问题，可联系 GekkoTech 支持。",
        ],
      },
    } satisfies Record<Section, SectionCopy>,
  },
  en: {
    navigation: "GekkoTech Pro information",
    emailLabel: "Contact support",
    labels: { overview: "Overview", support: "Support", privacy: "Privacy", terms: "Terms" },
    sections: {
      overview: {
        title: "GekkoTech Pro",
        paragraphs: [
          "Research U.S. equities and the U.S. economy in ChatGPT and Codex. Connect an existing GekkoTech Pro account to look up securities, query quarterly financials and economic indicators, find charts, and read available forecast summaries.",
          "Results provide dates, units, and coverage where available. Optional permissions let you read your saved research, add watchlist entries, or save a new stock data template.",
        ],
      },
      support: {
        title: "GekkoTech Pro Support",
        paragraphs: [
          "Contact GekkoTech Support using the email link below for help connecting an account, reporting a data issue, or making a privacy request.",
          "For a tool issue, include the approximate time, the kind of request, and any ticker or indicator you can share. Keep passwords, verification codes, and access tokens out of your message.",
        ],
      },
      privacy: {
        title: "GekkoTech Pro Privacy Policy",
        paragraphs: [
          "This policy covers how GekkoTech handles personal data when you use GekkoTech Pro through ChatGPT or Codex. GekkoTech uses account identifiers, subscription eligibility, the authorized client, and permission scopes to verify access. We process the tickers, indicators, dates, and other parameters you submit to fulfill requests. We record call timing, concurrency, and monthly totals by account to enforce rate limits and usage allowances.",
          "If you grant optional personal permissions, GekkoTech can retrieve your watchlists, stock data templates, macro templates, strategies, or completed reports when requested. It can also add watchlist entries or save a new stock data template when you request those actions. Basic research access requires none of these optional permissions.",
          "We return results to the ChatGPT or Codex client you use. Authorized operators and service providers handle records needed for hosting, backups, or email delivery. If you request a chart or an event pack, GekkoTech creates temporary files accessible to anyone with their links during the 24-hour link lifetime.",
          "OAuth grants expire after 30 days. Expiration or revocation ends access under that grant. Authorization and monthly usage records can remain for operations and auditing. Short-term rate-limit records are cleared on subsequent activity once they are outside the rate window and no call is using them. Backups are kept according to the service’s backup rotation.",
          "You can revoke authorization in GekkoTech’s AI Data Connection settings. Contact Support to request access to, correction of, or deletion of personal data, or to ask to close your account. Account closure ends login sessions. Support handles account-data deletion requests separately.",
        ],
      },
      terms: {
        title: "GekkoTech Pro Terms of Service",
        paragraphs: [
          "These terms apply to GekkoTech Pro in ChatGPT and Codex. You need a valid GekkoTech account and the applicable subscription entitlement. Available tools, data, and personal features depend on your permissions and quota. The plugin supports research and cannot execute trades, process payments, or start a subscription.",
          "Market data, financial statements, and economic releases may be delayed, revised, or incomplete. Forecasts are model estimates. Check dates, units, and the underlying disclosures before relying on results, and follow applicable data-source terms.",
          "Protect your account and access credentials. Use data you have permission to access and follow applicable laws, data licenses, and platform rules. Contact GekkoTech Support if you find an error or have an access issue.",
        ],
      },
    } satisfies Record<Section, SectionCopy>,
  },
};
