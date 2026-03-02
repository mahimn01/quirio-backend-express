// src/config/database.ts (Example Adaptation)
import { Sequelize, Dialect, Options } from 'sequelize';
import config from './config';

const NODE_ENV = process.env.NODE_ENV || 'development';
const appConfig = config[NODE_ENV];

console.log(`[Database] Initializing Sequelize for NODE_ENV: ${appConfig.env}`);
console.log('[Database] Loaded DB connection details (obfuscated):', JSON.stringify({
    ...appConfig.db,
    password: appConfig.db.password ? '********' : undefined,
    url: appConfig.db.url ? appConfig.db.url.replace(/:(.*)@/, ':********@') : undefined,
}, null, 2));


let sequelize: Sequelize;

if (appConfig.db.url) {
    const options: Options = {
        dialect: appConfig.db.dialect,
        logging: appConfig.db.logging,
        dialectOptions: appConfig.db.dialectOptions,
    };
    sequelize = new Sequelize(appConfig.db.url, options);
} else if (
    appConfig.db.database &&
    appConfig.db.username &&
    // appConfig.db.password is not strictly required by Sequelize constructor if dialect supports other auth
    appConfig.db.host &&
    appConfig.db.port
) {
    sequelize = new Sequelize(
        appConfig.db.database,
        appConfig.db.username,
        appConfig.db.password, // Password can be undefined for some auth methods
        {
            host: appConfig.db.host,
            port: appConfig.db.port,
            dialect: appConfig.db.dialect,
            logging: appConfig.db.logging,
            dialectOptions: appConfig.db.dialectOptions,
        },
    );
} else {
    console.error('[Database] FATAL: Insufficient database configuration parameters.');
    process.exit(1);
}

const connectDB = async (): Promise<void> => {
    try {
        await sequelize.authenticate();
        console.log(`[Database] PostgreSQL connected successfully to database: ${sequelize.getDatabaseName()}`);
        
        if (appConfig.forceDbSync && (appConfig.env === 'development' || appConfig.env === 'test')) {
            console.warn(`[Database] WARNING: FORCE_DB_SYNC is true. Syncing database (force: true)...`);
            await sequelize.sync({ force: true });
            console.log('[Database] Database synced (forced).');
        } else if (appConfig.env === 'development') {
            // In development, you might want a less destructive sync
            // await sequelize.sync({ alter: true });
            // console.log('[Database] Database synced (alter: true).');
        }

    } catch (error) {
        console.error('[Database] FATAL: PostgreSQL connection error:', error);
        // Log relevant config, but be careful with secrets
        console.error('[Database] Environment variables related to DB might be missing or incorrect.');
        console.error(`[Database] Current NODE_ENV: ${appConfig.env}`);
        console.error(`[Database] DB Config (obfuscated): host=${appConfig.db.host}, port=${appConfig.db.port}, dbname=${appConfig.db.database}, user=${appConfig.db.username}`);
        process.exit(1);
    }
};

const closeDatabase = async (): Promise<void> => {
    try {
        await sequelize.close();
        console.log('[Database] Connection closed successfully');
    } catch (error) {
        console.error('[Database] Error closing connection:', error);
        throw error;
    }
};

export { sequelize, connectDB, closeDatabase };