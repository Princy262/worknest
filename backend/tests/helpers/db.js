import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import '../../models/Company.js';
import '../../models/Department.js';
import '../../models/Team.js';
import '../../models/User.js';
import '../../models/AuditLog.js';
import '../../models/AssistantUsage.js';

let server;

// Starts a throwaway MongoDB in memory and connects Mongoose to it.
export const startDb = async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri('worknest_test'));
  // Build the unique indexes first, so duplicate rules are enforced exactly as in real life
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
};

export const stopDb = async () => {
  await mongoose.disconnect();
  if (server) await server.stop();
};