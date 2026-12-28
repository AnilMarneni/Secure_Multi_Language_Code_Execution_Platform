'use strict';
require('dotenv').config();
const { createApp } = require('./app');
const connectDB = require('./config/db');
const { MemoryStore, MongooseStore } = require('./store');

const PORT = process.env.PORT || 5000;

async function main() {
  const connected = await connectDB();
  const store = connected
    ? new MongooseStore(require('./models/Submission'))
    : new MemoryStore();
  const app = createApp({ store });
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT} (storage=${store.mode}, executor=${app.locals.executor.mode})`);
  });
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { main };
