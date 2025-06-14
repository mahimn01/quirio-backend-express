// config/config.js - Sequelize CLI Configuration
require('dotenv').config();

const createConfig = (env) => {
  const baseConfig = {
    username: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 5432,
    dialect: process.env.DB_DIALECT || 'postgres',
    logging: env === 'test' ? false : console.log,
  };

  switch (env) {
    case 'development':
      return {
        ...baseConfig,
        database: process.env.DB_NAME || 'your_app_dev',
      };
    case 'test':
      return {
        ...baseConfig,
        database: `${process.env.DB_NAME || 'your_app'}_test`,
        logging: false,
      };
    case 'staging':
      return {
        ...baseConfig,
        database: process.env.DB_NAME || 'your_app_staging',
      };
    case 'production':
      return {
        ...baseConfig,
        database: process.env.DB_NAME || 'your_app_prod',
        dialectOptions: {
          ssl: process.env.DB_SSL === 'true' ? {
            require: true,
            rejectUnauthorized: false
          } : false
        }
      };
    default:
      throw new Error(`Unknown environment: ${env}`);
  }
};

module.exports = {
  development: createConfig('development'),
  test: createConfig('test'),
  staging: createConfig('staging'),
  production: createConfig('production'),
};