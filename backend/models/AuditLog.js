import mongoose from 'mongoose';
import { AUDIT_ACTIONS, AUDIT_TARGET_TYPES } from '../utils/constants.js';

const auditLogSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, immutable: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    actorName: { type: String, required: true, immutable: true }, // the actor's name at that moment
    actorRole: { type: String, required: true, immutable: true }, // and their role
    action: { type: String, enum: Object.values(AUDIT_ACTIONS), required: true, immutable: true },
    targetType: { type: String, enum: Object.values(AUDIT_TARGET_TYPES), required: true, immutable: true },
    target: { type: mongoose.Schema.Types.ObjectId, immutable: true }, // the id of what was changed
    targetName: { type: String, immutable: true }, // its name at that moment
    details: { type: mongoose.Schema.Types.Mixed, immutable: true }, // a few safe facts, never secrets
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// The log is always read for one company, newest first.
auditLogSchema.index({ company: 1, createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

export default AuditLog;