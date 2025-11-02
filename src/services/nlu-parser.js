const chrono = require('chrono-node');
const Ajv = require('ajv');
const LLMClient = require('./llm-client');

const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });

const transactionSchema = {
  type: 'object',
  required: ['amount'],
  properties: {
    amount: { type: 'number', exclusiveMinimum: 0 },
    currency: { type: 'string' },
    categoryId: { type: 'string' },
    categoryName: { type: 'string' },
    occursAt: { type: 'string' },
    timeSlot: { type: ['string', 'null'] },
    note: { type: ['string', 'null'] },
    payTypeId: { type: ['string', 'null'] },
    payTypeName: { type: ['string', 'null'] },
    location: { type: ['string', 'null'] },
    sourceText: { type: 'string' },
    confidence: { type: ['number', 'null'] },
    warnings: {
      type: 'array',
      items: { type: 'string' },
    },
  },
};

const responseSchema = {
  type: 'object',
  required: ['transactions'],
  properties: {
    transactions: {
      type: 'array',
      minItems: 1,
      items: transactionSchema,
    },
    metadata: {
      type: 'object',
      properties: {
        model: { type: 'string' },
        usage: { type: 'object' },
      },
    },
  },
};

const validateResponse = ajv.compile(responseSchema);

const SLOT_KEYWORDS = {
  morning: ['早', '清晨', '上午'],
  noon: ['午', '中午'],
  afternoon: ['下午'],
  evening: ['晚上', '晚餐', '晚饭', '傍晚'],
  night: ['夜宵', '宵夜', '凌晨', '深夜'],
};

const SLOT_FROM_HOUR = [
  { slot: 'morning', start: 5, end: 10 },
  { slot: 'noon', start: 10, end: 13 },
  { slot: 'afternoon', start: 13, end: 18 },
  { slot: 'evening', start: 18, end: 22 },
  { slot: 'night', start: 22, end: 24 },
  { slot: 'night', start: 0, end: 5 },
];

const DEFAULT_CURRENCY = 'CNY';

function parseChineseAmount(text) {
  const numerals = {
    零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  };
  const units = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  let total = 0;
  let current = 0;
  let hasChinese = false;

  for (const char of text) {
    if (char in numerals) {
      current = numerals[char];
      hasChinese = true;
    } else if (char in units) {
      if (current === 0) current = 1;
      current *= units[char];
      total += current;
      current = 0;
      hasChinese = true;
    } else {
      continue;
    }
  }

  if (!hasChinese) return null;
  return total + current;
}

function extractAmount(text) {
  const numericMatch = text.match(/(\d+(?:\.\d+)?)/);
  if (numericMatch) {
    return Number(numericMatch[1]);
  }

  const chineseAmount = parseChineseAmount(text);
  if (chineseAmount) {
    return chineseAmount;
  }

  return null;
}

function detectCurrency(text) {
  if (/美元|美金|USD/i.test(text)) return 'USD';
  if (/港币|HKD/i.test(text)) return 'HKD';
  if (/日元|JPY/i.test(text)) return 'JPY';
  if (/欧元|EUR/i.test(text)) return 'EUR';
  return DEFAULT_CURRENCY;
}

function detectTimeSlot(text, date) {
  const lowered = text.toLowerCase();
  for (const [slot, keywords] of Object.entries(SLOT_KEYWORDS)) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      return slot;
    }
  }

  if (date instanceof Date && !Number.isNaN(date.getHours())) {
    const hour = date.getHours();
    const slotFromHour = SLOT_FROM_HOUR.find((range) => hour >= range.start && hour < range.end);
    if (slotFromHour) return slotFromHour.slot;
  }

  if (/morning/.test(lowered)) return 'morning';
  if (/noon|lunch/.test(lowered)) return 'noon';
  if (/afternoon/.test(lowered)) return 'afternoon';
  if (/evening|dinner/.test(lowered)) return 'evening';
  if (/night|midnight|supper/.test(lowered)) return 'night';

  return null;
}

function normalizeDate(parsedDate) {
  if (!parsedDate) return null;
  try {
    const iso = parsedDate.toISOString();
    return iso;
  } catch (error) {
    return null;
  }
}

function splitAliases(aliases) {
  if (!aliases) return [];
  return aliases
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function matchByAlias(text, collection) {
  const lowered = text.toLowerCase();
  for (const item of collection) {
    const candidates = [item.name, ...splitAliases(item.aliases)];
    if (candidates.some((candidate) => candidate && lowered.includes(candidate.toLowerCase()))) {
      return item;
    }
  }
  return null;
}

/**
 * NLUParser 负责调用大模型并结合规则实现账目字段提取。
 */
class NLUParser {
  constructor({ prisma, llmClient, logger }) {
    this.prisma = prisma;
    this.llmClient = llmClient || new LLMClient({ logger });
    this.logger = logger;

    this.categoriesCache = null;
    this.payTypesCache = null;
  }

  async getCategories() {
    if (!this.categoriesCache) {
      try {
        this.categoriesCache = await this.prisma.category.findMany({
          orderBy: { name: 'asc' },
        });
      } catch (error) {
        throw new Error('获取分类数据失败，请确认数据库已执行最新迁移并存在 Category 表');
      }
    }
    return this.categoriesCache;
  }

  async getPayTypes() {
    if (!this.payTypesCache) {
      try {
        this.payTypesCache = await this.prisma.payType.findMany({
          orderBy: { name: 'asc' },
        });
      } catch (error) {
        throw new Error('获取支付方式数据失败，请确认数据库已执行最新迁移并存在 PayType 表');
      }
    }
    return this.payTypesCache;
  }

  buildSystemPrompt(categories, payTypes) {
    const categoryLines = categories
      .map((cat) => `- ${cat.name} (id: ${cat.id}, type: ${cat.type}, aliases: ${splitAliases(cat.aliases).join('/') || '无'})`)
      .join('\n');

    const payTypeLines = payTypes
      .map((pay) => `- ${pay.name} (id: ${pay.id}, aliases: ${splitAliases(pay.aliases).join('/') || '无'})`)
      .join('\n');

    return [
      '你是一个中文记账助手，需要从用户的自然语言描述中提取账目信息。',
      '只输出 JSON 对象，不能包含多余文字。',
      '字段说明：',
      'transactions: 数组，可包含多条账目。',
      '每条账目字段：',
      '  - amount: 必填，数字，金额。',
      '  - currency: 必填，默认 CNY，若描述提及其它货币需识别。',
      '  - categoryId: 分类 ID，必须从下方分类中选择；若无法确定，请留空并在 warnings 中说明。',
      '  - categoryName: 分类名称，若缺少 categoryId，可给出模型判断的名称。',
      '  - occursAt: 若能解析具体日期时间，请给 ISO8601 格式；否则可省略。',
      '  - timeSlot: 若文本包含早/中/晚或具体时间，请映射为 morning/noon/afternoon/evening/night。',
      '  - note: 用户备注，提炼核心意图，如“请朋友吃饭”。',
      '  - payTypeId/payTypeName: 支付方式，如微信、支付宝、现金；可为空。',
      '  - location: 消费地点名称；可为空。',
      '  - sourceText: 原始文本，原样返回。',
      '  - confidence: 0～1 之间数字，代表模型置信度；若不确定可给 0.5。',
      '  - warnings: 字符串数组，对不确定或缺失的字段做出说明。',
      '若文本中包含多条消费，请拆分为多条 transactions。',
      '',
      '可选分类列表：',
      categoryLines || '- 暂无分类信息',
      '',
      '可选支付方式列表：',
      payTypeLines || '- 暂无支付方式信息',
      '',
      '输出示例：',
      '{ "transactions": [ { "amount": 36.5, "currency": "CNY", "categoryId": "cat_food", "occursAt": "2025-11-02T12:30:00+08:00", "timeSlot": "noon", "note": "请朋友吃饭", "payTypeId": "pay_wechat", "location": "海底捞", "sourceText": "昨天请朋友吃饭花了120块，微信付的", "confidence": 0.8, "warnings": [] } ] }',
    ].join('\n');
  }

  buildUserPrompt({ text, referenceDate, locale }) {
    return [
      `原始文本：${text}`,
      `参考日期：${referenceDate}`,
      `语言：${locale || 'zh-CN'}`,
      '请按要求返回 JSON。',
    ].join('\n');
  }

  parseJsonSafely(content) {
    try {
      return JSON.parse(content);
    } catch (error) {
      // 尝试提取 JSON 片段
      const match = content.match(/\{[\s\S]*\}/);
      if (match) {
        return JSON.parse(match[0]);
      }
      throw error;
    }
  }

  async callLLM(input) {
    try {
      const result = await this.llmClient.createJsonCompletion(input);
      const data = this.parseJsonSafely(result.content);
      return {
        data,
        metadata: {
          model: result.model,
          usage: result.usage,
        },
      };
    } catch (error) {
      if (this.logger) {
        this.logger.warn({ err: error }, 'LLM 解析失败，尝试规则兜底');
      }
      return null;
    }
  }

  async parse({ text, referenceDate, locale }) {
    if (!text || !text.trim()) {
      return { transactions: [], metadata: {}, warnings: ['请输入有效的描述文本'] };
    }

    const trimmedText = text.trim();
    const reference = referenceDate ? new Date(referenceDate) : new Date();
    const categories = await this.getCategories();
    const payTypes = await this.getPayTypes();

    const systemPrompt = this.buildSystemPrompt(categories, payTypes);
    const userPrompt = this.buildUserPrompt({
      text: trimmedText,
      referenceDate: reference.toISOString(),
      locale: locale || 'zh-CN',
    });

    let llmResult = null;
    if (process.env.AI_API_KEY) {
      llmResult = await this.callLLM({ systemPrompt, userPrompt });
    } else if (this.logger) {
      this.logger.warn('AI_API_KEY 未配置，跳过大模型解析，仅使用规则兜底');
    }

    let resultPayload = llmResult?.data;
    const metadata = llmResult?.metadata || { model: 'rule-based' };

    if (resultPayload && !validateResponse(resultPayload)) {
      if (this.logger) {
        this.logger.warn(
          { errors: validateResponse.errors },
          'LLM 返回数据未通过校验，启用规则兜底',
        );
      }
      resultPayload = null;
    }

    if (!resultPayload) {
      const fallback = await this.ruleBasedParse({
        text: trimmedText,
        reference,
        categories,
        payTypes,
      });

      return {
        transactions: [fallback],
        metadata,
      };
    }

    const normalizedTransactions = resultPayload.transactions.map((transaction) => this.normalizeTransaction({
      raw: transaction,
      text: trimmedText,
      reference,
      categories,
      payTypes,
    }));

    return {
      transactions: normalizedTransactions,
      metadata,
    };
  }

  normalizeTransaction({ raw, text, reference, categories, payTypes }) {
    const amount = typeof raw.amount === 'number' ? raw.amount : extractAmount(text);
    const currency = raw.currency || detectCurrency(text);
    const occursAt = raw.occursAt
      ? normalizeDate(new Date(raw.occursAt))
      : normalizeDate(chrono.parseDate(text, reference, { forwardDate: true }));
    const timeSlot = raw.timeSlot || detectTimeSlot(text, occursAt ? new Date(occursAt) : null);

    const category = raw.categoryId
      ? categories.find((item) => item.id === raw.categoryId)
      : categories.find((item) => item.name === raw.categoryName)
        || matchByAlias(text, categories);

    const payType = raw.payTypeId
      ? payTypes.find((item) => item.id === raw.payTypeId)
      : payTypes.find((item) => item.name === raw.payTypeName)
        || matchByAlias(text, payTypes);

    const warnings = Array.isArray(raw.warnings) ? [...raw.warnings] : [];

    if (!amount || Number.isNaN(amount)) {
      warnings.push('未能识别金额，请手动填写');
    }

    if (!category) {
      warnings.push('未能识别消费类型，请确认分类');
    }

    return {
      amount: amount || null,
      currency,
      categoryId: category?.id || null,
      categoryName: category?.name || raw.categoryName || null,
      occursAt,
      timeSlot,
      note: raw.note || this.extractNote(text),
      payTypeId: payType?.id || null,
      payTypeName: payType?.name || raw.payTypeName || null,
      location: raw.location || this.extractLocation(text),
      sourceText: text,
      confidence: typeof raw.confidence === 'number' ? raw.confidence : (raw.warnings?.length ? 0.6 : 0.8),
      warnings,
    };
  }

  async ruleBasedParse({ text, reference, categories, payTypes }) {
    const amount = extractAmount(text);
    const currency = detectCurrency(text);
    const occursAt = normalizeDate(chrono.parseDate(text, reference, { forwardDate: true }));
    const timeSlot = detectTimeSlot(text, occursAt ? new Date(occursAt) : null);

    const category = matchByAlias(text, categories);
    const payType = matchByAlias(text, payTypes);

    const warnings = [];
    if (!amount) warnings.push('规则解析未识别金额，请手动填写');
    if (!category) warnings.push('规则解析未识别消费类型，请确认分类');

    return {
      amount: amount || null,
      currency,
      categoryId: category?.id || null,
      categoryName: category?.name || null,
      occursAt,
      timeSlot,
      note: this.extractNote(text),
      payTypeId: payType?.id || null,
      payTypeName: payType?.name || null,
      location: this.extractLocation(text),
      sourceText: text,
      confidence: 0.4,
      warnings,
    };
  }

  extractNote(text) {
    // 简单规则：提取“请…吃饭”“买…”“付款”等短语
    const match = text.match(/(请[^，。,.]+|买[^，。,.]+|吃饭|付款|付的|充值|提现)/);
    return match ? match[0] : null;
  }

  extractLocation(text) {
    // 识别“在XXX”“到XXX”“去XXX”模式
    const match = text.match(/在([^\s，。,.]{2,20})/);
    if (match) return match[1];
    const matchTo = text.match(/去([^\s，。,.]{2,20})/);
    if (matchTo) return matchTo[1];
    return null;
  }
}

module.exports = NLUParser;
