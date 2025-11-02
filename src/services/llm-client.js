const DEFAULT_TIMEOUT_MS = 15000;
const MAX_RETRIES = 2;

// 简单的重试等待，避免频繁请求失败
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * LLMClient 负责与大模型交互，默认兼容 OpenAI Chat Completion 接口。
 * 可通过环境变量配置 API 地址、模型名称与超时时长。
 */
class LLMClient {
  constructor(options = {}) {
    this.logger = options.logger;
    this.provider = process.env.AI_PROVIDER || 'openai';
    this.apiKey = options.apiKey || process.env.AI_API_KEY;
    this.model = options.model || process.env.AI_MODEL || 'gpt-4o-mini';
    this.baseUrl = options.baseUrl || process.env.AI_BASE_URL || 'https://api.openai.com/v1';
    this.timeoutMs = Number(process.env.AI_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  }

  ensureConfigured() {
    if (!this.apiKey) {
      throw new Error('AI_API_KEY 未配置，无法调用大模型进行语义解析');
    }
  }

  /**
   * 调用大模型并期望返回 JSON 格式文本。
   */
  async createJsonCompletion({ systemPrompt, userPrompt, maxTokens = 800 }) {
    this.ensureConfigured();

    const url = `${this.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body = {
      model: this.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: maxTokens,
    };

    let lastError;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (!response.ok) {
          const errorBody = await response.text();
          throw new Error(`LLM 请求失败: ${response.status} ${response.statusText} ${errorBody}`);
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content;

        if (!content) {
          throw new Error('LLM 返回结果为空，请检查模型配置');
        }

        return {
          content,
          model: data.model || this.model,
          usage: data.usage,
        };
      } catch (error) {
        lastError = error;
        if (this.logger) {
          this.logger.error({ err: error, attempt }, 'LLM 请求失败');
        }
        if (attempt < MAX_RETRIES) {
          await delay(500 * (attempt + 1));
        }
      }
    }

    throw lastError || new Error('LLM 请求失败');
  }
}

module.exports = LLMClient;
