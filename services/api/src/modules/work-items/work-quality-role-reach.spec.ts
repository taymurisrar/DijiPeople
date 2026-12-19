import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkQualityController } from './work-quality.controller';

/*
 * DP-MASTER WP-37.S1. A review is a judgement about someone's work, so it is not an
 * ordinary work-items.write act. Evaluated through the guard's own decision function
 * against what provisioning really grants each of the nine system roles.
 *
 * Reading: administrators, CEO (tenant-wide), HR and managers (the service narrows
 * the rows to their reach). Reviewing: administrators, HR, managers. Defining
 * rubrics, plans and the taxonomy, and drawing a sample: administrators and HR.
 * The employee role reaches nothing.
 */
const READ = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];
const REVIEW = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];
const MANAGE = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];
const ALL_ROLES = Object.values(ROLE_KEYS);

const READ_ROUTES = [
  'listRubrics',
  'getRubric',
  'listCategories',
  'listPlans',
  'listReviews',
  'findReview',
  'metrics',
];
const REVIEW_ROUTES = ['createAdHoc', 'submit', 'waive'];
const MANAGE_ROUTES = [
  'createRubric',
  'updateRubric',
  'createDraft',
  'updateDraft',
  'publish',
  'createCategory',
  'updateCategory',
  'createPlan',
  'updatePlan',
  'draw',
];

describe('who reaches the work-quality routes', () => {
  it.each(READ_ROUTES)('%s: read roles only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkQualityController, handler),
      }).toEqual({ role, reaches: READ.includes(role) });
    }
  });

  it.each(REVIEW_ROUTES)('%s: review roles only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkQualityController, handler),
      }).toEqual({ role, reaches: REVIEW.includes(role) });
    }
  });

  it.each(MANAGE_ROUTES)('%s: manage roles only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkQualityController, handler),
      }).toEqual({ role, reaches: MANAGE.includes(role) });
    }
  });

  it('lets the CEO read but not review, and a manager review but not define', () => {
    expect(roleCanReach(ROLE_KEYS.CEO, WorkQualityController, 'metrics')).toBe(
      true,
    );
    expect(roleCanReach(ROLE_KEYS.CEO, WorkQualityController, 'submit')).toBe(
      false,
    );
    expect(
      roleCanReach(ROLE_KEYS.MANAGER, WorkQualityController, 'submit'),
    ).toBe(true);
    expect(
      roleCanReach(ROLE_KEYS.MANAGER, WorkQualityController, 'createPlan'),
    ).toBe(false);
    expect(
      roleCanReach(ROLE_KEYS.EMPLOYEE, WorkQualityController, 'listReviews'),
    ).toBe(false);
  });
});
