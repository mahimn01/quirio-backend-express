// jest.setup.ts
import { sequelize } from './src/config/database';
import App from './src/App';

beforeAll(async () => {
  const app = new App();
  await app.init();
  await sequelize.sync({ force: true });
}, 30000); // Increase timeout to 30 seconds

afterAll(async () => {
  await sequelize.close();
});
