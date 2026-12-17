const test = require('node:test');
const assert = require('node:assert/strict');
const catalogs = require('../js/catalogs.js');

const { CATALOGS, GROUPS, can, hasAnyRole, toBody, updateMask, recordLabel, queryFields, listColumns, fieldLabel } = catalogs;

test('every catalog of the first version is in a group and every group lists existing catalogs', () => {
  const listed = Object.values(GROUPS).flatMap((g) => g.collections);
  assert.deepEqual([...listed].sort(), Object.keys(CATALOGS).sort());
});

test('roles map to the levels of document 070', () => {
  const reader = { roles: ['reference-reader'] };
  const hrReader = { roles: ['reference-hr-reader'] };
  const admin = { roles: ['reference-admin'] };
  const hrAdmin = { roles: ['reference-hr-admin'] };
  assert.ok(can(reader, 'countries', 'R') && !can(reader, 'countries', 'C') && !can(reader, 'salaries', 'R'));
  assert.ok(can(hrReader, 'salaries', 'R') && !can(hrReader, 'salaries', 'C'));
  assert.ok(can(admin, 'countries', 'D') && can(admin, 'employees', 'X') && !can(admin, 'employees', 'U') && !can(admin, 'absences', 'R'));
  assert.ok(can(hrAdmin, 'employees', 'C') && can(hrAdmin, 'salaries', 'D') && !can(hrAdmin, 'countries', 'U'));
  assert.ok(hasAnyRole(hrAdmin) && !hasAnyRole({ roles: ['offline_access'] }) && !hasAnyRole(null));
});

test('the body types the inputs: numbers for ids and amounts, null for empty optional fields', () => {
  assert.deepEqual(toBody('salaries', { employee_id: '5', amount: '150000.50', currency_id: '1', start_date: '2026-01-01', end_date: '' }),
    { employee_id: 5, amount: 150000.5, currency_id: 1, start_date: '2026-01-01', end_date: null });
  assert.deepEqual(toBody('org_units', { code: ' qa ', name: 'QA', kind: 'TEAM', parent_id: '' }),
    { code: 'qa', name: 'QA', kind: 'TEAM', parent_id: null });
  assert.deepEqual(toBody('employees', { personnel_number: '1024', family_name: 'Petrova', given_name: 'Maria', middle_name: '', email: 'm@example.org', username: 'm.petrova', hire_date: '2026-11-02' }),
    { personnel_number: '1024', family_name: 'Petrova', given_name: 'Maria', middle_name: null, email: 'm@example.org', username: 'm.petrova', hire_date: '2026-11-02' });
  assert.equal(toBody('currencies', { code: 'USD', number: '840', name: '', decimals: '2' }).name, '', 'a required field stays empty for the service to report');
});

test('the update mask names the changed updatable fields only', () => {
  const stored = { id: 2, personnel_number: '1024', family_name: 'Petrova', given_name: 'Maria', middle_name: null, email: 'm@example.org', username: 'm.petrova', hire_date: '2026-11-02' };
  assert.deepEqual(updateMask('employees', stored, { ...stored, middle_name: '', email: 'maria@example.org', username: 'changed' }), ['email']);
  assert.deepEqual(updateMask('employees', stored, { ...stored, family_name: 'Petrova ' }), []);
  assert.deepEqual(updateMask('assignments', { employee_id: 1, org_unit_id: 2, position_id: 3, start_date: '2026-01-01', end_date: null }, { end_date: '2026-06-30' }), ['end_date']);
});

test('labels and columns: an employee by the full name, a dated record by its id, a classifier by code and name', () => {
  assert.equal(recordLabel('employees', { id: 1, family_name: 'Иванов', given_name: 'Иван', middle_name: 'Иванович' }), 'Иванов Иван Иванович');
  assert.equal(recordLabel('employees', { id: 1, family_name: 'Иванов', given_name: 'Иван', middle_name: null }), 'Иванов Иван');
  assert.equal(recordLabel('assignments', { id: 7 }), '#7');
  assert.equal(recordLabel('currencies', { id: 1, code: 'RUB', name: 'Рубль' }), 'RUB Рубль');
  assert.deepEqual(listColumns('positions'), ['name', 'code', 'id', 'is_deleted']);
  assert.equal(catalogs.primaryColumn('positions'), 'name');
  assert.equal(catalogs.primaryColumn('employees'), 'family_name');
  assert.equal(catalogs.primaryColumn('assignments'), 'employee_id');
  assert.ok(listColumns('employees').includes('account_state'));
  assert.ok(!listColumns('employees').includes('given_name') && !listColumns('employees').includes('username'));
  assert.ok(queryFields('employees').includes('account_user_id') && queryFields('employees').includes('revision'));
  assert.ok(!queryFields('employees').includes('id'), 'the service does not sort or filter by id');
  assert.equal(fieldLabel('employees', 'account_state'), 'Учётная запись');
  assert.equal(fieldLabel('employees', 'unknown'), 'unknown');
});

test('table cells name a referenced record shortly: the name without the code, an employee without the patronymic', () => {
  const { shortLabel } = catalogs;
  assert.equal(shortLabel('org_units', { id: 5, code: 'dev-backend', name: 'Команда backend' }), 'Команда backend');
  assert.equal(shortLabel('employees', { id: 1, family_name: 'Иванов', given_name: 'Иван', middle_name: 'Иванович' }), 'Иванов Иван');
  assert.equal(shortLabel('assignments', { id: 7 }), '#7');
  assert.equal(shortLabel('currencies', { id: 1, code: 'RUB', name: 'Российский рубль' }), 'Российский рубль');
});

test('the stable code of a classifier, a unit and a position is set on creation only and never goes into the update mask', () => {
  for (const collection of ['project_roles', 'grades', 'org_units', 'positions']) {
    const field = CATALOGS[collection].fields.find((f) => f.name === 'code');
    assert.equal(field.immutable, true, `${collection}.code`);
    assert.match(field.hint, /после создания не меняется/);
  }
  const mask = updateMask('grades', { code: 'senior', name: 'Senior', rank: 3 }, { code: 'expert', name: 'Expert', rank: 3 });
  assert.deepEqual(mask, ['name']);
});

test('an assignment takes an optional grade and the employee shows the grade of the assignment in effect', () => {
  const grade = CATALOGS.assignments.fields.find((f) => f.name === 'grade_id');
  assert.equal(grade.ref, 'grades');
  assert.ok(!grade.required);
  assert.ok(CATALOGS.employees.readOnly.some((f) => f.name === 'grade_id' && f.ref === 'grades'));
});
