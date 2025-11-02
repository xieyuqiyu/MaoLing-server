const Fastify = require('fastify');
const swagger = require('@fastify/swagger');
const swaggerUI = require('@fastify/swagger-ui');
const transactionsRoutes = require('./routes/transactions');
const nluRoutes = require('./routes/nlu');
const prismaPlugin = require('./plugins/prisma');
const nluPlugin = require('./plugins/nlu');

/**
 * 构建 Fastify 应用实例，集中处理插件与公共配置，方便测试与复用。
 */
function buildApp(options = {}) {
  const isProd = process.env.NODE_ENV === 'production';

  // 日志配置：生产环境输出 JSON，开发环境使用 pino-pretty 便于阅读
  const app = Fastify({
    logger: isProd
      ? { level: 'info' }
      : {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:standard',
            },
          },
        },
    ...options,
  });

  // 请求进入和响应完成时打印日志，便于排查问题
  app.addHook('onRequest', async (request) => {
    // 记录请求开始时间用于耗时统计
    request._startAt = process.hrtime.bigint();

    if (request.log?.info) {
      request.log.info(
        { url: request.url, method: request.method, body: request.body },
        '收到请求',
      );
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    if (request.log?.info) {
      let duration;
      if (typeof reply.getResponseTime === 'function') {
        duration = reply.getResponseTime();
      } else if (request._startAt) {
        const diff = process.hrtime.bigint() - request._startAt;
        duration = Number(diff) / 1e6; // 转为毫秒保留小数
      }

      request.log.info(
        {
          url: request.url,
          method: request.method,
          statusCode: reply.statusCode,
          duration,
        },
        '请求处理完成',
      );
    }
  });

  // 注册 Swagger 组件，输出 OpenAPI 文档
  app.register(swagger, {
    openapi: {
      info: {
        title: 'MaoLing 记账服务',
        description: '提供账目 CRUD 与汇总能力的轻量接口服务',
        version: '1.0.0',
      },
      servers: [
        {
          url: 'http://localhost:3000',
          description: '本地开发环境',
        },
      ],
    },
  });

  // 提供 Swagger UI 页面，默认访问 /docs
  app.register(swaggerUI, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: false,
    },
    staticCSP: true,
    transformStaticCSP: (header) => header,
  });

  // 注册 Prisma 插件，统一管理数据库连接
  app.register(prismaPlugin);

  // 注册 NLU 插件，提供自然语言解析能力
  app.register(nluPlugin);

  // 健康检查接口，便于运维监控
  app.get('/health', {
    schema: {
      tags: ['系统'],
      summary: '服务健康检查',
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string' },
          },
        },
      },
    },
  }, async () => ({ status: 'ok' }));

  app.register(transactionsRoutes, { prefix: '/transactions' });
  app.register(nluRoutes, { prefix: '/api/nlu' });

  return app;
}

module.exports = buildApp;
