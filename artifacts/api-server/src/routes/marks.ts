import { Router, type IRouter } from "express";
import {
  GetMarkAuditTrailParams,
  GetMarkAuditTrailResponse,
  GetMarksSheetParams,
  GetMarksSheetResponse,
  GetTeacherDashboardParams,
  GetTeacherDashboardResponse,
  SaveSubjectMarksBody,
  SaveSubjectMarksParams,
  SaveSubjectMarksResponse,
} from "@workspace/api-zod";
import {
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";
import { badRequest, resolveAccess, sendError } from "../lib/examinationAccess";
import {
  getMarkAuditTrail,
  getMarksSheet,
  getTeacherDashboard,
  saveSubjectMarks,
  type MarkSaveOutcome,
} from "../lib/marksService";

const router: IRouter = Router();
const guards = [requireSameOrigin, loadCurrentUser, requireActiveAccount];

function serializeOutcome(outcome: MarkSaveOutcome) {
  switch (outcome.status) {
    case "saved":
    case "unchanged":
      return {
        enrollmentId: outcome.enrollmentId,
        status: outcome.status,
        marks: outcome.marks,
        version: outcome.version,
        updatedAt: outcome.updatedAt,
        updatedByName: null,
        code: null,
        message: null,
      };
    case "conflict":
      return {
        enrollmentId: outcome.enrollmentId,
        status: outcome.status,
        marks: outcome.marks,
        version: outcome.version,
        updatedAt: outcome.updatedAt,
        updatedByName: outcome.updatedByName,
        code: "conflict",
        message: outcome.message,
      };
    case "rejected":
      return {
        enrollmentId: outcome.enrollmentId,
        status: outcome.status,
        marks: null,
        version: null,
        updatedAt: null,
        updatedByName: null,
        code: outcome.code,
        message: outcome.message,
      };
  }
}

router.get(
  "/schools/:schoolId/teacher-dashboard",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetTeacherDashboardParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const dashboard = await getTeacherDashboard({
        schoolId: params.data.schoolId,
        userId: req.appUser!.id,
      });
      res.json(GetTeacherDashboardResponse.parse(dashboard));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examinations/:examinationId/classes/:classId/marks-sheet",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetMarksSheetParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const sheet = await getMarksSheet({
        ...params.data,
        userId: req.appUser!.id,
        scope: access.viewer.scope,
      });
      res.json(GetMarksSheetResponse.parse(sheet));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.put(
  "/schools/:schoolId/examinations/:examinationId/classes/:classId/subjects/:subjectId/marks",
  ...guards,
  async (req, res): Promise<void> => {
    const params = SaveSubjectMarksParams.safeParse(req.params);
    const body = SaveSubjectMarksBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      // Membership in the school is required; the allocation, class, subject and
      // open-window rules are enforced inside saveSubjectMarks on the server.
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const outcomes = await saveSubjectMarks({
        ...params.data,
        userId: req.appUser!.id,
        entries: body.data.entries,
      });
      res.json(SaveSubjectMarksResponse.parse({ outcomes: outcomes.map(serializeOutcome) }));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examinations/:examinationId/classes/:classId/mark-audit",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetMarkAuditTrailParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: true });
      if (!access) return;
      const trail = await getMarkAuditTrail(params.data);
      res.json(GetMarkAuditTrailResponse.parse(trail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

export default router;
