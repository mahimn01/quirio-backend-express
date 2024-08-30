import winston from 'winston';
import path from 'path';
import environment from './environment';

const logger = winston.createLogger({
	level: environment.NODE_ENV === 'production' ? 'info' : 'debug',
	format: winston.format.combine(
		winston.format.timestamp(),
		winston.format.errors({ stack: true }),
		winston.format.splat(),
		winston.format.json(),
	),
	defaultMeta: { service: 'quirio-backend' },
	transports: [
		new winston.transports.File({
			filename: path.join(__dirname, '../../logs/error.log'),
			level: 'error',
		}),
		new winston.transports.File({
			filename: path.join(__dirname, '../../logs/combined.log'),
		}),
	],
});

if (environment.NODE_ENV !== 'production') {
	logger.add(
		new winston.transports.Console({
			format: winston.format.combine(
				winston.format.colorize(),
				winston.format.simple(),
			),
		}),
	);
}

export default logger;
