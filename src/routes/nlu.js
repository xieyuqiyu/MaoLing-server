// NLU 语义解析路由：将自然语言描述转为账目结构
function nluRoutes(fastify, _opts, done) {
  const transactionSchema = {
    type: 'object',
    properties: {
      amount: { type: ['number', 'null'] },
      currency: { type: 'string' },
      categoryId: { type: ['string', 'null'] },
      categoryName: { type: ['string', 'null'] },
      occursAt: { type: ['string', 'null'], format: 'date-time' },
      timeSlot: {
        type: ['string', 'null'],
        enum: ['morning', 'noon', 'afternoon', 'evening', 'night', null],
      },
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
    required: ['amount', 'currency', 'sourceText', 'warnings'],
  };

  fastify.post('/parse', {
    schema: {
      tags: ['语义解析'],
      summary: '解析自然语言账目',
      body: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: {
          text: { type: 'string', minLength: 1 },
          locale: { type: 'string', enum: ['zh-CN', 'en-US'] },
          referenceDate: { type: 'string', format: 'date-time' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            transactions: {
              type: 'array',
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
          required: ['transactions'],
        },
      },
    },
  }, async (request) => {
    const { text, locale, referenceDate } = request.body;
    const result = await fastify.nluParser.parse({
      text,
      locale,
      referenceDate,
    });

    return result;
  });

  done();
}

module.exports = nluRoutes;
