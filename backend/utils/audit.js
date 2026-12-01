import AuditLog from '../models/AuditLog.js';

// Writes one audit entry. A failure is logged but never breaks the action that was already done.
// "actor" is the logged-in person. "company" is only needed when the actor has none (the Platform Owner).
export const logAudit = async ({ actor, company, action, targetType, target, targetName, details }) => {
  try {
    await AuditLog.create({
      company: company ?? actor.company,
      actor: actor._id,
      actorName: actor.name,
      actorRole: actor.role,
      action,
      targetType,
      target,
      targetName,
      details,
    });
  } catch (error) {
    console.error('Audit log failed:', error.message);
  }
};

// The fields of a loaded record that were changed and not yet saved.
// "contact" and "contact.phone" count once, as "contact.phone".
export const changedFields = (doc) => {
  const paths = doc.modifiedPaths();
  return paths.filter((path) => !paths.some((other) => other !== path && other.startsWith(`${path}.`)));
};

// Sets a text field only when its value really changes. Missing, unset and empty all count as
// "empty", so saving an untouched empty box doesn't look like a change (or store empty text).
export const setIfChanged = (doc, path, value) => {
  if ((doc.get(path) ?? '') === value) return;
  doc.set(path, value);
};