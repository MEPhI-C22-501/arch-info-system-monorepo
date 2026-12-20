import type { Context } from '../../context';

export function timeCredit(context: Context, assigneeId: string | null, choice: string | null) {
  const { roles, users, userId } = context;
  const canChoose = roles.includes('LEAD') && context.permissions.includes('time.create');
  const alternatives = canChoose ? users.filter(user => user.active && user.id !== userId) : [];
  const selected = canChoose ? choice ?? assigneeId ?? userId : userId;
  // Never silently switch to the author when the selected employee has been deactivated.
  const employeeId = selected === userId || alternatives.some(user => user.id === selected) ? selected : '';
  return { canChoose, alternatives, employeeId };
}
