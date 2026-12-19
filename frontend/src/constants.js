// These values must match backend/utils/constants.js exactly.

export const ROLES = {
  PLATFORM_OWNER: 'PLATFORM_OWNER',
  COMPANY_HEAD: 'COMPANY_HEAD',
  DEPT_HEAD: 'DEPT_HEAD',
  TEAM_MANAGER: 'TEAM_MANAGER',
  EMPLOYEE: 'EMPLOYEE',
};

export const EMPLOYMENT_STATUS = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  ON_LEAVE: 'ON_LEAVE',
};

export const COMPANY_STATUS = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
};

// Friendly names shown in the interface
export const ROLE_LABELS = {
  PLATFORM_OWNER: 'Platform Owner',
  COMPANY_HEAD: 'Company Head',
  DEPT_HEAD: 'Department Head',
  TEAM_MANAGER: 'Team Manager',
  EMPLOYEE: 'Employee',
};

export const STATUS_LABELS = {
  ACTIVE: 'Active',
  ON_LEAVE: 'On Leave',
  INACTIVE: 'Inactive',
};

// Rank of each role. Must match backend/utils/constants.js.
export const ROLE_LEVELS = {
  PLATFORM_OWNER: 5,
  COMPANY_HEAD: 4,
  DEPT_HEAD: 3,
  TEAM_MANAGER: 2,
  EMPLOYEE: 1,
};

// Must match the action names in backend/utils/constants.js. Friendly text for the audit log screen.
export const AUDIT_ACTION_LABELS = {
  USER_CREATED: 'Added a person',
  USER_UPDATED: 'Updated a person',
  USER_DEACTIVATED: 'Deactivated a person',
  USER_PASSWORD_RESET: 'Reset a password',
  USER_INVITED: 'Sent an invitation',
  USER_POSITION_CHANGED: 'Changed a position',
  DEPARTMENT_CREATED: 'Created a department',
  DEPARTMENT_UPDATED: 'Updated a department',
  DEPARTMENT_DELETED: 'Deleted a department',
  TEAM_CREATED: 'Created a team',
  TEAM_UPDATED: 'Updated a team',
  TEAM_DELETED: 'Deleted a team',
  COMPANY_CREATED: 'Company created',
  COMPANY_UPDATED: 'Company details changed',
  COMPANY_STATUS_CHANGED: 'Company status changed',
  COMPANY_HEAD_PASSWORD_RESET: 'Company Head password reset',
};

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS);

export const AUDIT_TARGET_LABELS = {
  USER: 'Person',
  DEPARTMENT: 'Department',
  TEAM: 'Team',
  COMPANY: 'Company',
};

// The roles a person may create: only roles ranked below their own.
export const getCreatableRoles = (role) =>
  Object.keys(ROLE_LEVELS).filter((r) => ROLE_LEVELS[r] < ROLE_LEVELS[role]);

// How a position change is described in the history.
export const POSITION_KIND_LABELS = {
  JOINED: 'Joined',
  PROMOTION: 'Promoted',
  DEMOTION: 'Moved to a lower role',
  TRANSFER: 'Transferred',
};
