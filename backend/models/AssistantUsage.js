import mongoose from 'mongoose';

const assistantUsageSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true }, // for example "user:<id>:2026-12-12"
  count: { type: Number }, // no default: the first question creates the row with a count of 1
  expiresAt: { type: Date, required: true },
});

// MongoDB removes each row once its expiry time passes
assistantUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const AssistantUsage = mongoose.model('AssistantUsage', assistantUsageSchema);

export default AssistantUsage;