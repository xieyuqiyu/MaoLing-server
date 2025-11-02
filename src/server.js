const buildApp = require('./app');

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const swaggerPath = '/docs';

// 根据监听 host 计算对外展示的可访问地址
function getPublicHost(rawHost) {
  if (rawHost === '0.0.0.0' || rawHost === '::') {
    return 'localhost';
  }
  return rawHost;
}

// 解析数据库连接字符串，仅输出必要信息并隐藏密码
function describeDatabase(url) {
  if (!url) {
    return '未配置 DATABASE_URL，无法显示数据库信息';
  }

  try {
    const parsed = new URL(url);
    const maskedAuth = parsed.password ? `${parsed.username}:***` : parsed.username || 'anonymous';
    const databaseName = parsed.pathname ? parsed.pathname.replace(/^\//, '') : '';
    return `${parsed.protocol}//${maskedAuth}@${parsed.hostname}:${parsed.port || '3306'}/${databaseName}`;
  } catch (error) {
    return `无法解析数据库链接，请检查格式。原始值：${url}`;
  }
}

const app = buildApp();

async function start() {
  try {
    await app.listen({ port, host });
    const displayHost = getPublicHost(host);
    const baseUrl = `http://${displayHost}:${port}`;

    app.log.info(`服务已启动：${baseUrl}`);
    app.log.info(`Swagger 文档地址：${baseUrl}${swaggerPath}`);
    app.log.info(`数据库连接：${describeDatabase(process.env.DATABASE_URL)}`);
    app.log.info('如需关闭服务，请使用 Ctrl+C');
  } catch (err) {
    app.log.error(err, '服务启动失败');
    process.exit(1);
  }
}

start();
