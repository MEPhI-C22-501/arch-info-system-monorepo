import { describe, expect, it } from 'vitest';
import { emptyContext } from '../../context';
import { timeCredit } from './timeCredit';

const lead = {
  ...emptyContext, userId: 'lead', roles: ['LEAD'], permissions: ['time.create'],
  users: ['lead', 'worker', 'other', 'former'].map(id => ({
    id, name: id, active: id !== 'former', departmentId: null, teamId: null,
  })),
};

describe('time attribution', () => {
  it('preselects the assigned worker for a lead and accepts an explicit override', () => {
    expect(timeCredit(lead, 'worker', null).employeeId).toBe('worker');
    expect(timeCredit(lead, 'worker', 'other').employeeId).toBe('other');
    expect(timeCredit(lead, 'worker', 'lead').employeeId).toBe('lead');
    expect(timeCredit(lead, null, null).employeeId).toBe('lead');
  });
  it('requires a new choice if the employee is unavailable', () => {
    expect(timeCredit(lead, 'former', null).employeeId).toBe('');
    expect(timeCredit(lead, 'worker', 'former').employeeId).toBe('');
  });
  it('prevents a member from crediting another user', () => {
    const member = { ...lead, roles: ['MEMBER'], userId: 'worker' };
    expect(timeCredit(member, 'other', 'other')).toEqual({ canChoose: false, employeeId: 'worker', alternatives: [] });
  });
});
