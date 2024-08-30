// testApp.ts
import App from '../src/App';
import { Application } from 'express';
import { connectDB } from '../src/config/database'; // Import your database connection function

const initApp = async (): Promise<Application> => {
	await connectDB(); // Ensure database is connected
	const app = new App();
	await app.init();
	return app.express;
};

export default initApp;
