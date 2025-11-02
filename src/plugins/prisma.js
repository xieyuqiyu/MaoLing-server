const fp = require('fastify-plugin');
const { PrismaClient } = require('@prisma/client');

// Prisma 插件：在 Fastify 中共享 PrismaClient 实例
async function prismaPlugin(fastify) {
  const prisma = new PrismaClient();

  try {
    await prisma.$connect();
    fastify.log.info('数据库连接成功');
  } catch (error) {
    fastify.log.error({ err: error }, '数据库连接失败');
    throw error;
  }

  fastify.decorate('prisma', prisma);

  // 在服务关闭时断开数据库连接
  fastify.addHook('onClose', async () => {
    await prisma.$disconnect();
    fastify.log.info('数据库连接已关闭');
  });
}

module.exports = fp(prismaPlugin);
