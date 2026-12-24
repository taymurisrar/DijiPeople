import {
  ENTITLEMENT_GATED_CONTROLLERS,
  TENANT_FEATURE_KEYS,
} from '../../common/constants/tenant-features';

/*
 * DP-MASTER WP-15.S2 residual 4. Which tier each work-intelligence surface sits in:
 *   overtime and billable time (WorkUtilizationController) ........ work-management
 *   retainer HOURS consumption ..................................... work-management
 *   skills a person holds .......................................... work-management
 *   labor cost, margin, retainer VALUE and terms, budgets, forecast .. work-intelligence
 * Growth and Enterprise carry the first tier; only Enterprise (and a Custom plan that
 * selects it) carries the second. plan-entitlement-matrix.spec.ts proves the plans.
 */
const WM = TENANT_FEATURE_KEYS.WORK_MANAGEMENT;
const WI = TENANT_FEATURE_KEYS.WORK_INTELLIGENCE;

describe('work-intelligence entitlement tiers', () => {
  it.each([
    ['WorkUtilizationController', WM],
    ['WorkRetainersController', WM],
    ['EmployeeSkillsController', WM],
    ['TrainingCoursesController', WM],
    ['TrainingAssignmentsController', WM],
    ['TrainingQuizzesController', WM],
    ['QualificationsController', WM],
    ['DevelopmentController', WM],
    ['CompetenciesController', WM],
    ['KpiDefinitionsController', WM],
    ['KpiAssignmentsController', WM],
    ['KpiSourcesController', WM],
    ['TrainingRulesController', WM],
    ['CertificationTypesController', WM],
    ['CertificationsController', WM],
    ['LaborRatesController', WI],
    ['WorkLaborCostController', WI],
    ['WorkPlanningController', WI],
    ['WorkRetainerSetupController', TENANT_FEATURE_KEYS.WORK_MANAGEMENT],
  ])('%s is gated by %s', (controller, feature) => {
    expect(ENTITLEMENT_GATED_CONTROLLERS[controller]).toBe(feature);
  });
});
