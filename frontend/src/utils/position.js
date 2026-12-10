import { ROLE_LABELS } from '../constants';

export const describePosition = (position) => {
  if (!position) return '-';
  const where = [position.department, position.team].filter(Boolean).join(' / ');
  return [ROLE_LABELS[position.role] || position.role, where].filter(Boolean).join(', ');
};