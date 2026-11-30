import request from 'supertest';
import app from '../../app.js';
import Company from '../../models/Company.js';
import Department from '../../models/Department.js';
import Team from '../../models/Team.js';
import User from '../../models/User.js';
import makeUsername from '../../utils/makeUsername.js';
import { ROLES, COMPANY_STATUS } from '../../utils/constants.js';

const { PLATFORM_OWNER, COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE } = ROLES;

export const PASSWORD = 'Test@12345'; // every test person uses this password

// Creates one person. The password is hashed by the User model, exactly as in real use.
const person = (data) =>
  User.create({
    password: PASSWORD,
    mustChangePassword: false, // otherwise the forced-change rule would block every route
    username: makeUsername(data.name, data.employeeId || ''),
    ...data,
  });

// Builds a small world of three companies:
//
//   Acme      Ann (head)
//               Technology: Tom (head)  -> Frontend team: Fay (manager), Alice, Bob
//                                       -> Backend team:  Ben (manager), Dan, Eve
//               HR:         Hana (head) -> Hugo
//   Zenith    Zed (head), Zoe (dept head), Zack (employee)
//   Dormant   Dora (head), a company that is switched off
//   plus      Pat, the Platform Owner, who belongs to no company
export const buildWorld = async () => {
  const owner = await person({
    name: 'Pat Owner',
    username: 'patowner',
    email: 'owner@worknest.test',
    role: PLATFORM_OWNER,
  });

  // ----- Acme -----
  const acme = await Company.create({ name: 'Acme' });
  const tech = await Department.create({ name: 'Technology', company: acme._id });
  const hr = await Department.create({ name: 'HR', company: acme._id });
  const frontend = await Team.create({ name: 'Frontend', company: acme._id, department: tech._id });
  const backend = await Team.create({ name: 'Backend', company: acme._id, department: tech._id });

  const inAcme = { company: acme._id };
  const ceoA = await person({ ...inAcme, name: 'Ann Head', employeeId: '1', email: 'ann@acme.test', role: COMPANY_HEAD });
  const techHead = await person({
    ...inAcme, name: 'Tom Tech', employeeId: '11', email: 'tom@acme.test',
    role: DEPT_HEAD, department: tech._id, reportingManager: ceoA._id,
  });
  const hrHead = await person({
    ...inAcme, name: 'Hana Hr', employeeId: '12', email: 'hana@acme.test',
    role: DEPT_HEAD, department: hr._id, reportingManager: ceoA._id,
  });
  const feManager = await person({
    ...inAcme, name: 'Fay Front', employeeId: '21', email: 'fay@acme.test',
    role: TEAM_MANAGER, department: tech._id, team: frontend._id, reportingManager: techHead._id,
  });
  const beManager = await person({
    ...inAcme, name: 'Ben Back', employeeId: '22', email: 'ben@acme.test',
    role: TEAM_MANAGER, department: tech._id, team: backend._id, reportingManager: techHead._id,
  });
  const feA = await person({
    ...inAcme, name: 'Alice Alpha', employeeId: '101', email: 'alice@acme.test',
    role: EMPLOYEE, department: tech._id, team: frontend._id, reportingManager: feManager._id,
  });
  const feB = await person({
    ...inAcme, name: 'Bob Beta', employeeId: '102', email: 'bob@acme.test',
    role: EMPLOYEE, department: tech._id, team: frontend._id, reportingManager: feManager._id,
  });
  const beD = await person({
    ...inAcme, name: 'Dan Delta', employeeId: '103', email: 'dan@acme.test',
    role: EMPLOYEE, department: tech._id, team: backend._id, reportingManager: beManager._id,
  });
  const beE = await person({
    ...inAcme, name: 'Eve Echo', employeeId: '104', email: 'eve@acme.test',
    role: EMPLOYEE, department: tech._id, team: backend._id, reportingManager: beManager._id,
  });
  const hrEmp = await person({
    ...inAcme, name: 'Hugo Hr', employeeId: '105', email: 'hugo@acme.test',
    role: EMPLOYEE, department: hr._id, reportingManager: hrHead._id,
  });

  // Link the heads and managers to their positions
  tech.head = techHead._id;
  hr.head = hrHead._id;
  frontend.manager = feManager._id;
  backend.manager = beManager._id;
  await Promise.all([tech.save(), hr.save(), frontend.save(), backend.save()]);

  // ----- Zenith (note: it reuses employee IDs 1, 11 and 101, which is allowed in another company) -----
  const zenith = await Company.create({ name: 'Zenith' });
  const zDept = await Department.create({ name: 'Operations', company: zenith._id });
  const zTeam = await Team.create({ name: 'Support', company: zenith._id, department: zDept._id });
  const inZenith = { company: zenith._id };
  const ceoZ = await person({ ...inZenith, name: 'Zed Head', employeeId: '1', email: 'zed@zenith.test', role: COMPANY_HEAD });
  const zoeHead = await person({
    ...inZenith, name: 'Zoe Ops', employeeId: '11', email: 'zoe@zenith.test',
    role: DEPT_HEAD, department: zDept._id, reportingManager: ceoZ._id,
  });
  const zackEmp = await person({
    ...inZenith, name: 'Zack Sup', employeeId: '101', email: 'zack@zenith.test',
    role: EMPLOYEE, department: zDept._id, team: zTeam._id, reportingManager: zoeHead._id,
  });
  zDept.head = zoeHead._id;
  await zDept.save();

  // ----- A company that has been switched off -----
  const dormant = await Company.create({ name: 'Dormant Co', status: COMPANY_STATUS.INACTIVE });
  const dormantHead = await person({
    company: dormant._id, name: 'Dora Head', employeeId: '1', email: 'dora@dormant.test', role: COMPANY_HEAD,
  });

  return {
    owner, acme, zenith, dormant, tech, hr, frontend, backend, zDept, zTeam,
    ceoA, techHead, hrHead, feManager, beManager, feA, feB, beD, beE, hrEmp,
    ceoZ, zoeHead, zackEmp, dormantHead,
  };
};

// Logs one person in. The returned "agent" is like a browser that keeps the login cookie.
export const login = async (user) => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ identifier: user.email, password: PASSWORD });
  if (res.status !== 200) {
    throw new Error(`Test login failed for ${user.email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return agent;
};

// Logs in several people at once. Returns { ceoA: agent, techHead: agent, ... }
export const loginAll = async (world, keys) => {
  const agents = {};
  await Promise.all(
    keys.map(async (key) => {
      agents[key] = await login(world[key]);
    })
  );
  return agents;
};