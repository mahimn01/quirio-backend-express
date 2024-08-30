import SystemStatusController from '../../src/components/system-status/SystemStatusController';
import logger from '../../src/lib/logger';
import registerRoutes from '../../src/routes';

jest.mock('../../src/components/system-status/SystemStatusController', () => ({
	__esModule: true,
	default: jest.fn().mockImplementation(() => ({
		basePath: 'system-status',
		routes: jest.fn().mockReturnValue([
			{ method: 'get', path: '/test-get', handler: jest.fn() },
			{ method: 'post', path: '/test-post', handler: jest.fn() },
			{ method: 'put', path: '/test-put', handler: jest.fn() },
			{ method: 'patch', path: '/test-patch', handler: jest.fn() },
			{ method: 'delete', path: '/test-delete', handler: jest.fn() },
		]),
	})),
}));

jest.mock('../../src/lib/logger', () => ({
	info: jest.fn(),
	error: jest.fn(),
}));

describe('registerRoutes', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('should register routes for each controller', () => {
		expect(() => registerRoutes()).not.toThrow();
		expect(SystemStatusController).toHaveBeenCalledTimes(1);
	});

	it('should throw an error for invalid HTTP method', () => {
		(SystemStatusController as jest.Mock).mockImplementationOnce(() => ({
			basePath: 'system-status',
			routes: () => [
				{
					method: 'option',
					path: '/test-option',
					handler: jest.fn(),
				},
			],
		}));

		expect(() => registerRoutes()).toThrow(
			"Invalid HTTP method: 'option' for path: /test-option. Use 'options' instead.",
		);
	});

	it('should log error when unable to register routes', () => {
		const error = new Error('Test error');
		(SystemStatusController as jest.Mock).mockImplementationOnce(() => {
			throw error;
		});

		expect(() => registerRoutes()).toThrow('Test error');
		expect(logger.error).toHaveBeenCalledWith(
			'Unable to register the routes:',
			error,
		);
	});
});
