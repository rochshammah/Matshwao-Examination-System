import { Router, type IRouter } from "express";
import {
  CompareExaminationsBody,
  CompareExaminationsParams,
  CompareExaminationsResponse,
  CreateAlertRuleBody,
  CreateAlertRuleParams,
  CreateAlertRuleResponse,
  DeleteAlertRuleParams,
  GetAnalysisSettingsParams,
  GetAnalysisSettingsResponse,
  GetExaminationAnalysisBody,
  GetExaminationAnalysisParams,
  GetExaminationAnalysisResponse,
  GetExaminationRankingsBody,
  GetExaminationRankingsParams,
  GetExaminationRankingsResponse,
  GetPerformanceAlertsParams,
  GetPerformanceAlertsResponse,
  ListAlertRulesParams,
  ListAlertRulesResponse,
  ListAnalysisScopesParams,
  ListAnalysisScopesResponse,
  SaveAnalysisSettingsBody,
  SaveAnalysisSettingsParams,
  SaveAnalysisSettingsResponse,
  UpdateAlertRuleBody,
  UpdateAlertRuleParams,
  UpdateAlertRuleResponse,
} from "@workspace/api-zod";
import { loadCurrentUser, requireActiveAccount, requireSameOrigin } from "../middlewares/appAuth";
import { badRequest, resolveAccess, sendError } from "../lib/examinationAccess";
import {
  compareExaminations,
  createAlertRule,
  deleteAlertRule,
  getAnalysisReport,
  getAnalysisSettings,
  getPerformanceAlerts,
  getRankings,
  listAlertRules,
  listAnalysisScopes,
  saveAnalysisSettings,
  updateAlertRule,
} from "../lib/analysisService";

const router: IRouter = Router();
const guards = [requireSameOrigin, loadCurrentUser, requireActiveAccount];

router.get("/schools/:schoolId/examinations/:examinationId/analysis-scopes", ...guards, async (req, res): Promise<void> => {
  const params = ListAnalysisScopesParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    const result = await listAnalysisScopes({ ...params.data, viewer: access.viewer });
    res.json(ListAnalysisScopesResponse.parse(result));
  } catch (error) { sendError(req, res, error); }
});

router.post("/schools/:schoolId/examinations/:examinationId/analysis", ...guards, async (req, res): Promise<void> => {
  const params = GetExaminationAnalysisParams.safeParse(req.params);
  const body = GetExaminationAnalysisBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    const report = await getAnalysisReport({ ...params.data, viewer: access.viewer, scope: body.data.scope });
    res.json(GetExaminationAnalysisResponse.parse(report));
  } catch (error) { sendError(req, res, error); }
});

router.post("/schools/:schoolId/examinations/:examinationId/rankings", ...guards, async (req, res): Promise<void> => {
  const params = GetExaminationRankingsParams.safeParse(req.params);
  const body = GetExaminationRankingsBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    const result = await getRankings({ ...params.data, viewer: access.viewer, scope: body.data.scope, subjectId: body.data.subjectId });
    res.json(GetExaminationRankingsResponse.parse(result));
  } catch (error) { sendError(req, res, error); }
});

router.get("/schools/:schoolId/examinations/:examinationId/performance-alerts", ...guards, async (req, res): Promise<void> => {
  const params = GetPerformanceAlertsParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    const result = await getPerformanceAlerts({ ...params.data, viewer: access.viewer });
    res.json(GetPerformanceAlertsResponse.parse(result));
  } catch (error) { sendError(req, res, error); }
});

router.post("/schools/:schoolId/analysis/comparisons", ...guards, async (req, res): Promise<void> => {
  const params = CompareExaminationsParams.safeParse(req.params);
  const body = CompareExaminationsBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    const result = await compareExaminations({ schoolId: params.data.schoolId, viewer: access.viewer, ...body.data });
    res.json(CompareExaminationsResponse.parse(result));
  } catch (error) { sendError(req, res, error); }
});

router.get("/schools/:schoolId/analysis-settings", ...guards, async (req, res): Promise<void> => {
  const params = GetAnalysisSettingsParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
    if (!access) return;
    res.json(GetAnalysisSettingsResponse.parse(await getAnalysisSettings(params.data.schoolId)));
  } catch (error) { sendError(req, res, error); }
});

router.put("/schools/:schoolId/analysis-settings", ...guards, async (req, res): Promise<void> => {
  const params = SaveAnalysisSettingsParams.safeParse(req.params);
  const body = SaveAnalysisSettingsBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
    if (!access) return;
    const saved = await saveAnalysisSettings({ schoolId: params.data.schoolId, actorUserId: req.appUser!.id, groups: body.data });
    res.json(SaveAnalysisSettingsResponse.parse(saved));
  } catch (error) { sendError(req, res, error); }
});

router.get("/schools/:schoolId/alert-rules", ...guards, async (req, res): Promise<void> => {
  const params = ListAlertRulesParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
    if (!access) return;
    res.json(ListAlertRulesResponse.parse(await listAlertRules(params.data.schoolId)));
  } catch (error) { sendError(req, res, error); }
});

router.post("/schools/:schoolId/alert-rules", ...guards, async (req, res): Promise<void> => {
  const params = CreateAlertRuleParams.safeParse(req.params);
  const body = CreateAlertRuleBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
    if (!access) return;
    const rule = await createAlertRule({ schoolId: params.data.schoolId, actorUserId: req.appUser!.id, rule: body.data });
    res.status(201).json(CreateAlertRuleResponse.parse(rule));
  } catch (error) { sendError(req, res, error); }
});

router.patch("/schools/:schoolId/alert-rules/:ruleId", ...guards, async (req, res): Promise<void> => {
  const params = UpdateAlertRuleParams.safeParse(req.params);
  const body = UpdateAlertRuleBody.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params.error, body.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
    if (!access) return;
    const rule = await updateAlertRule({ ...params.data, actorUserId: req.appUser!.id, rule: body.data });
    res.json(UpdateAlertRuleResponse.parse(rule));
  } catch (error) { sendError(req, res, error); }
});

router.delete("/schools/:schoolId/alert-rules/:ruleId", ...guards, async (req, res): Promise<void> => {
  const params = DeleteAlertRuleParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
    if (!access) return;
    await deleteAlertRule({ ...params.data, actorUserId: req.appUser!.id });
    res.status(204).end();
  } catch (error) { sendError(req, res, error); }
});

export default router;
