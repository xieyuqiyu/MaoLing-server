const { Prisma } = require('@prisma/client');

// 将 Decimal 等数值类型转换为普通数字，便于返回给前端
function toNumber(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  if (typeof value.toNumber === 'function') return value.toNumber();
  return Number(value);
}

// 统一格式化账目返回值，保证 amount 为 number 类型
function serializeTransaction(transaction) {
  if (!transaction) return transaction;
  const { category, payType, ...rest } = transaction;

  return {
    ...rest,
    amount: toNumber(rest.amount),
    confidence: toNumber(rest.confidence),
    category: category
      ? {
          id: category.id,
          name: category.name,
          type: category.type,
        }
      : null,
    payType: payType
      ? {
          id: payType.id,
          name: payType.name,
        }
      : null,
  };
}

// 账目创建或更新时的请求体验证规则
const transactionBodySchema = {
  type: 'object',
  required: ['description', 'amount', 'type', 'occurredAt'],
  additionalProperties: false,
  properties: {
    description: { type: 'string', minLength: 1, maxLength: 255 },
    amount: { type: 'number', exclusiveMinimum: 0 },
    type: { type: 'string', enum: ['income', 'expense'] },
    occurredAt: { type: 'string', format: 'date-time' },
    currency: { type: 'string', minLength: 1, maxLength: 8 },
    categoryId: { type: 'string', format: 'uuid' },
    payTypeId: { type: 'string', format: 'uuid' },
    timeSlot: { type: 'string', enum: ['morning', 'noon', 'afternoon', 'evening', 'night'] },
    notes: { type: 'string', maxLength: 1024 },
    location: { type: 'string', maxLength: 255 },
    sourceText: { type: 'string', maxLength: 2048 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
};

// 账目在接口返回时的响应数据结构
const transactionResponseSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    description: { type: 'string' },
    amount: { type: 'number' },
    type: { type: 'string', enum: ['income', 'expense'] },
    occurredAt: { type: 'string', format: 'date-time' },
    currency: { type: 'string' },
    timeSlot: { type: ['string', 'null'], enum: ['morning', 'noon', 'afternoon', 'evening', 'night', null] },
    categoryId: { type: ['string', 'null'] },
    category: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string', enum: ['income', 'expense'] },
          },
          required: ['id', 'name', 'type'],
        },
      ],
    },
    payTypeId: { type: ['string', 'null'] },
    payType: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
          },
          required: ['id', 'name'],
        },
      ],
    },
    notes: { type: ['string', 'null'] },
    location: { type: ['string', 'null'] },
    sourceText: { type: ['string', 'null'] },
    confidence: { type: ['number', 'null'] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

function transactionsRoutes(fastify, _opts, done) {
  // 通过 fastify.prisma 操作数据库，替代内存存储
  // GET /transactions 获取列表，可选按收入/支出过滤
  fastify.get('/', {
    schema: {
      tags: ['账目'],
      summary: '获取账目列表',
      description: '可选使用查询参数 type=income/expense 对账目类型进行过滤。',
      querystring: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['income', 'expense'] },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            transactions: {
              type: 'array',
              items: transactionResponseSchema,
            },
          },
        },
      },
    },
  }, async (request) => {
    const { type } = request.query;
    const transactions = await fastify.prisma.transaction.findMany({
      where: type ? { type } : undefined,
      orderBy: { occurredAt: 'desc' },
      include: {
        category: true,
        payType: true,
      },
    });
    return { transactions: transactions.map(serializeTransaction) };
  });

  // 统一的未找到错误响应
  const notFoundSchema = {
    type: 'object',
    properties: {
      message: { type: 'string' },
    },
  };

  // GET /transactions/:id 查询单条账目
  fastify.get('/:id', {
    schema: {
      tags: ['账目'],
      summary: '查询单条账目详情',
      description: '通过账目 ID 返回完整详情。',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', format: 'uuid' } },
      },
      response: {
        200: transactionResponseSchema,
        404: notFoundSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const transaction = await fastify.prisma.transaction.findUnique({
      where: { id },
      include: {
        category: true,
        payType: true,
      },
    });

    if (!transaction) {
      reply.code(404);
      return { message: 'Transaction not found' };
    }

    return serializeTransaction(transaction);
  });

  // POST /transactions 创建新的账目
  fastify.post('/', {
    schema: {
      tags: ['账目'],
      summary: '新增账目',
      description: '创建一条新的收入或支出记录。',
      body: transactionBodySchema,
      response: {
        201: transactionResponseSchema,
      },
    },
  }, async (request, reply) => {
    const {
      description,
      amount,
      type,
      occurredAt,
      currency = 'CNY',
      categoryId = null,
      payTypeId = null,
      timeSlot = null,
      notes = null,
      location = null,
      sourceText = null,
      confidence = null,
    } = request.body;

    const transaction = await fastify.prisma.transaction.create({
      data: {
        description,
        amount,
        type,
        occurredAt: new Date(occurredAt),
        currency,
        timeSlot,
        categoryId,
        payTypeId,
        notes,
        location,
        sourceText,
        confidence,
      },
      include: {
        category: true,
        payType: true,
      },
    });

    reply.code(201);
    return serializeTransaction(transaction);
  });

  // PUT /transactions/:id 更新指定账目，部分字段可选
  fastify.put('/:id', {
    schema: {
      tags: ['账目'],
      summary: '更新账目',
      description: '根据账目 ID 局部或整体更新字段。',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', format: 'uuid' } },
      },
      body: {
        ...transactionBodySchema,
        required: [],
      },
      response: {
        200: transactionResponseSchema,
        404: notFoundSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const payload = request.body;

    const data = {};
    if (payload.description !== undefined) data.description = payload.description;
    if (payload.amount !== undefined) data.amount = payload.amount;
    if (payload.type !== undefined) data.type = payload.type;
    if (payload.occurredAt !== undefined) data.occurredAt = new Date(payload.occurredAt);
    if (payload.currency !== undefined) data.currency = payload.currency;
    if (payload.categoryId !== undefined) data.categoryId = payload.categoryId;
    if (payload.payTypeId !== undefined) data.payTypeId = payload.payTypeId;
    if (payload.timeSlot !== undefined) data.timeSlot = payload.timeSlot;
    if (payload.notes !== undefined) data.notes = payload.notes;
    if (payload.location !== undefined) data.location = payload.location;
    if (payload.sourceText !== undefined) data.sourceText = payload.sourceText;
    if (payload.confidence !== undefined) data.confidence = payload.confidence;

    try {
      const updated = await fastify.prisma.transaction.update({
        where: { id },
        data,
        include: {
          category: true,
          payType: true,
        },
      });

      return serializeTransaction(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        reply.code(404);
        return { message: 'Transaction not found' };
      }

      throw error;
    }
  });

  // DELETE /transactions/:id 删除指定账目
  fastify.delete('/:id', {
    schema: {
      tags: ['账目'],
      summary: '删除账目',
      description: '根据账目 ID 删除指定记录。',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', format: 'uuid' } },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
          },
        },
        404: notFoundSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;

    try {
      await fastify.prisma.transaction.delete({
        where: { id },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        reply.code(404);
        return { message: 'Transaction not found' };
      }

      throw error;
    }

    return { message: 'Transaction removed' };
  });

  // GET /transactions/summary 汇总当前收入、支出与结余
  fastify.get('/summary', {
    schema: {
      tags: ['账目'],
      summary: '账目汇总',
      description: '返回当前收入、支出与结余概览。',
      response: {
        200: {
          type: 'object',
          properties: {
            income: { type: 'number' },
            expense: { type: 'number' },
            balance: { type: 'number' },
          },
        },
      },
    },
  }, async () => {
    const summary = await fastify.prisma.transaction.groupBy({
      by: ['type'],
      _sum: { amount: true },
    });

    const income = toNumber(summary.find((item) => item.type === 'income')?._sum.amount) || 0;
    const expense = toNumber(summary.find((item) => item.type === 'expense')?._sum.amount) || 0;

    return {
      income,
      expense,
      balance: income - expense,
    };
  });

  done();
}

module.exports = transactionsRoutes;
