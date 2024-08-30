// testApp.ts
import App from '../src/App';
import { Application } from 'express';
import { connectDB, sequelize } from '../src/config/database';
import environment from '../src/config/environment';

const initApp = async (): Promise<Application> => {
  try {
    // Force set the environment to 'test'
    process.env.NODE_ENV = 'test';
    
    // Connect to the database
    await connectDB();
    
    // For test environment, force sync all models
    if (environment.NODE_ENV === 'test') {
      console.log('Syncing database for test environment...');
      await sequelize.sync({ force: true });
      console.log('Database synced successfully');
    }

    const app = new App();
    await app.init();
    
    return app.express;
  } catch (error) {
    console.error('Error initializing test app:', error);
    throw error;
  }
};

export default initApp;
