const fp = require('fastify-plugin');
const NLUParser = require('../services/nlu-parser');
const LLMClient = require('../services/llm-client');

/**
 * NLU 插件：装配 LLM 客户端与解析器，供路由调用。
 */
async function nluPlugin(fastify) {
  const llmClient = new LLMClient({ logger: fastify.log });
  const parser = new NLUParser({
    prisma: fastify.prisma,
    llmClient,
    logger: fastify.log,
  });

  fastify.decorate('llmClient', llmClient);
  fastify.decorate('nluParser', parser);
}

module.exports = fp(nluPlugin);
