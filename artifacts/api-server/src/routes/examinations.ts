import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import {
  AllocateExaminationTeacherBody,
  AllocateExaminationTeacherParams,
  AllocateExaminationTeacherResponse,
  ChangeExaminationAllocationBody,
  ChangeExaminationAllocationParams,
  ChangeExaminationAllocationResponse,
  CreateExaminationBody,
  CreateExaminationParams,
  CreateExaminationResponse,
  ExtendExaminationDeadlineBody,
  ExtendExaminationDeadlineParams,
  ExtendExaminationDeadlineResponse,
  GetExaminationMonitoringParams,
  GetExaminationMonitoringResponse,
  GetExaminationParams,
  GetExaminationResponse,
  GetMarkEntryAccessParams,
  GetMarkEntryAccessResponse,
  ListExaminationAllocationsParams,
  ListExaminationAllocationsResponse,
  ListExaminationsParams,
  ListExaminationsResponse,
  RemoveExaminationAllocationParams,
  RemoveExaminationAllocationResponse,
  ReopenExaminationBody,
  ReopenExaminationParams,
  ReopenExaminationResponse,
  SetExaminationResultsVisibilityBody,
  SetExaminationResultsVisibilityParams,
  SetExaminationResultsVisibilityResponse,
  SetExaminationStatusBody,
  SetExaminationStatusParams,
  SetExaminationStatusResponse,
  UpdateExaminationBody,
  UpdateExaminationParams,
  UpdateExaminationResponse,
} from "@workspace/api-zod";
import { db, membershipsTable, schoolsTable } from "@workspace/db";
import {
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";
import {
  allocateTeacherToClasses,
  authorizeMarkEntry,
  changeAllocationTeacher,
  removeAllocation,
} from "../lib/examinationAllocations";
import { ExaminationError } from "../lib/examinationErrors";
import {
  getExaminationDetail,
  getExaminationMonitoring,
  listExaminations,
  type ExaminationViewer,
} from "../lib/examinationQueries";
import {
  assertAcademicYearInSchool,
  changeMarkEntryDeadline,
  createExamination,
  setExaminationStatus,
  setResultsPublication,
  updateExamination,
} from "../lib/examinationService";
import { parseSchoolDateTime, SCHOOL_TIMEZONE } from "../lib/examinationWindow";

const router: IRouter = Router();
const guards = [requireSameOrigin, loadCurrentUser, requireActiveAccount];

type Access = { viewer: ExaminationViewer; timezone: string };

/**
 * Resolves what the signed-in user may do in the school named in the URL.
 * School scope always comes from the verified membership, never the request body.
 */
async function resolveAccess(
  req: Request,
  res: Response,
  schoolId: string,
  options: { manage: boolean },
): Promise<Access | null> {
  const user = req.appUser!;
  const [school] = await db
    .select({ id: schoolsTable.id, status: schoolsTable.status, timezone: schoolsTable.timezone })
    .from(schoolsTable)
    .where(eq(schoolsTable.id, schoolId))
    .limit(1);

  let scope: ExaminationViewer["scope"] | null = null;
  if (user.platformRole === "platform_admin") {
    scope = "manager";
  } else {
    const [membership] = await db
      .select({ role: membershipsTable.role })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.userId, user.id),
          eq(membershipsTable.schoolId, schoolId),
          eq(membershipsTable.isActive, true),
        ),
      )
      .limit(1);
    if (membership) {
      scope =
        membership.role === "super_teacher"
          ? "manager"
          : membership.role === "hod"
            ? "hod"
            : "teacher";
    }
  }

  // Do not reveal whether a school exists to people with no access to it.
  if (!scope || (user.platformRole !== "platform_admin" && !school)) {
    res.status(403).json({ error: "You do not have access to this school's examinations." });
    return null;
  }
  if (!school) {
    res.status(404).json({ error: "School not found." });
    return null;
  }
  if (school.status !== "active") {
    res.status(400).json({ error: "Examinations are unavailable for a suspended school." });
    return null;
  }
  if (options.manage && scope !== "manager") {
    res.status(403).json({
      error: "Only a Super Teacher can manage examinations, allocations and deadlines.",
    });
    return null;
  }
  return {
    viewer: { userId: user.id, scope },
    timezone: school.timezone || SCHOOL_TIMEZONE,
  };
}

function sendError(req: Request, res: Response, error: unknown) {
  if (error instanceof ExaminationError) {
    res.status(error.status).json({ error: error.message, ...(error.details ?? {}) });
    return;
  }
  req.log.error({ err: error }, "Examination request failed");
  res.status(500).json({ error: "Something went wrong. Please try again." });
}

function badRequest(res: Response, ...errors: Array<{ message: string } | undefined>) {
  res.status(400).json({ error: errors.find(Boolean)?.message ?? "Invalid request." });
}

function readDateTime(res: Response, value: string, timezone: string, label: string): Date | null {
  const parsed = parseSchoolDateTime(value, timezone);
  if (!parsed) {
    res.status(400).json({
      error: `${label} must be a valid date and time, for example 2026-06-12T16:30.`,
    });
    return null;
  }
  return parsed;
}

const managerView = (userId: string): ExaminationViewer => ({ userId, scope: "manager" });

router.get(
  "/schools/:schoolId/examinations",
  ...guards,
  async (req, res): Promise<void> => {
    const params = ListExaminationsParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const list = await listExaminations({ schoolId: params.data.schoolId, viewer: access.viewer });
      res.json(ListExaminationsResponse.parse(list));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.post(
  "/schools/:schoolId/examinations",
  ...guards,
  async (req, res): Promise<void> => {
    const params = CreateExaminationParams.safeParse(req.params);
    const body = CreateExaminationBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      const opensAt = readDateTime(res, body.data.markEntryOpensAt, access.timezone, "The opening time");
      if (!opensAt) return;
      const closesAt = readDateTime(res, body.data.markEntryClosesAt, access.timezone, "The closing time");
      if (!closesAt) return;
      await assertAcademicYearInSchool(schoolId, body.data.academicYearId);
      const created = await createExamination({
        schoolId,
        actorUserId: req.appUser!.id,
        academicYearId: body.data.academicYearId,
        name: body.data.name,
        description: body.data.description,
        markEntryOpensAt: opensAt,
        markEntryClosesAt: closesAt,
        settings: body.data.settings,
        classIds: body.data.classIds,
        subjectIds: body.data.subjectIds,
        subjectOverrides: body.data.subjectOverrides,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId: created.id,
        viewer: managerView(req.appUser!.id),
      });
      res.status(201).json(CreateExaminationResponse.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examination-monitoring",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetExaminationMonitoringParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const monitoring = await getExaminationMonitoring({
        schoolId: params.data.schoolId,
        viewer: access.viewer,
      });
      res.json(GetExaminationMonitoringResponse.parse(monitoring));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examinations/:examinationId",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetExaminationParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const detail = await getExaminationDetail({ ...params.data, viewer: access.viewer });
      res.json(GetExaminationResponse.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.patch(
  "/schools/:schoolId/examinations/:examinationId",
  ...guards,
  async (req, res): Promise<void> => {
    const params = UpdateExaminationParams.safeParse(req.params);
    const body = UpdateExaminationBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      let opensAt: Date | undefined;
      let closesAt: Date | undefined;
      if (body.data.markEntryOpensAt !== undefined) {
        const parsed = readDateTime(res, body.data.markEntryOpensAt, access.timezone, "The opening time");
        if (!parsed) return;
        opensAt = parsed;
      }
      if (body.data.markEntryClosesAt !== undefined) {
        const parsed = readDateTime(res, body.data.markEntryClosesAt, access.timezone, "The closing time");
        if (!parsed) return;
        closesAt = parsed;
      }
      await updateExamination({
        schoolId,
        examinationId,
        actorUserId: req.appUser!.id,
        name: body.data.name,
        description: body.data.description,
        markEntryOpensAt: opensAt,
        markEntryClosesAt: closesAt,
        settings: body.data.settings,
        classIds: body.data.classIds,
        subjectIds: body.data.subjectIds,
        subjectOverrides: body.data.subjectOverrides,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(UpdateExaminationResponse.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.put(
  "/schools/:schoolId/examinations/:examinationId/status",
  ...guards,
  async (req, res): Promise<void> => {
    const params = SetExaminationStatusParams.safeParse(req.params);
    const body = SetExaminationStatusBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      await setExaminationStatus({
        schoolId,
        examinationId,
        actorUserId: req.appUser!.id,
        status: body.data.status,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(SetExaminationStatusResponse.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

function deadlineRoute(kind: "extension" | "reopening") {
  const Params = kind === "extension" ? ExtendExaminationDeadlineParams : ReopenExaminationParams;
  const Body = kind === "extension" ? ExtendExaminationDeadlineBody : ReopenExaminationBody;
  const ResponseSchema =
    kind === "extension" ? ExtendExaminationDeadlineResponse : ReopenExaminationResponse;
  return async (req: Request, res: Response): Promise<void> => {
    const params = Params.safeParse(req.params);
    const body = Body.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId } = params.data;
      // Only Super Teachers (or platform administrators) can extend or reopen.
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      const closesAt = readDateTime(res, body.data.closesAt, access.timezone, "The new closing time");
      if (!closesAt) return;
      await changeMarkEntryDeadline({
        kind,
        schoolId,
        examinationId,
        actorUserId: req.appUser!.id,
        newClosesAt: closesAt,
        reason: body.data.reason,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(ResponseSchema.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  };
}
router.post(
  "/schools/:schoolId/examinations/:examinationId/deadline-extensions",
  ...guards,
  deadlineRoute("extension"),
);
router.post(
  "/schools/:schoolId/examinations/:examinationId/reopenings",
  ...guards,
  deadlineRoute("reopening"),
);

router.put(
  "/schools/:schoolId/examinations/:examinationId/results-visibility",
  ...guards,
  async (req, res): Promise<void> => {
    const params = SetExaminationResultsVisibilityParams.safeParse(req.params);
    const body = SetExaminationResultsVisibilityBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      await setResultsPublication({
        schoolId,
        examinationId,
        actorUserId: req.appUser!.id,
        published: body.data.published,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(SetExaminationResultsVisibilityResponse.parse(detail));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examinations/:examinationId/allocations",
  ...guards,
  async (req, res): Promise<void> => {
    const params = ListExaminationAllocationsParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const detail = await getExaminationDetail({ ...params.data, viewer: access.viewer });
      res.json(ListExaminationAllocationsResponse.parse(detail.examination.classes));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.post(
  "/schools/:schoolId/examinations/:examinationId/allocations",
  ...guards,
  async (req, res): Promise<void> => {
    const params = AllocateExaminationTeacherParams.safeParse(req.params);
    const body = AllocateExaminationTeacherBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      const result = await allocateTeacherToClasses({
        schoolId,
        examinationId,
        actorUserId: req.appUser!.id,
        teacherUserId: body.data.teacherUserId,
        classIds: body.data.classIds,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.status(201).json(
        AllocateExaminationTeacherResponse.parse({
          createdCount: result.created.length,
          unchangedCount: result.unchanged.length,
          classes: detail.examination.classes,
        }),
      );
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.patch(
  "/schools/:schoolId/examinations/:examinationId/allocations/:allocationId",
  ...guards,
  async (req, res): Promise<void> => {
    const params = ChangeExaminationAllocationParams.safeParse(req.params);
    const body = ChangeExaminationAllocationBody.safeParse(req.body);
    if (!params.success || !body.success) return badRequest(res, params.error, body.error);
    try {
      const { schoolId, examinationId, allocationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      await changeAllocationTeacher({
        schoolId,
        examinationId,
        allocationId,
        actorUserId: req.appUser!.id,
        teacherUserId: body.data.teacherUserId,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(ChangeExaminationAllocationResponse.parse(detail.examination.classes));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.delete(
  "/schools/:schoolId/examinations/:examinationId/allocations/:allocationId",
  ...guards,
  async (req, res): Promise<void> => {
    const params = RemoveExaminationAllocationParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const { schoolId, examinationId, allocationId } = params.data;
      const access = await resolveAccess(req, res, schoolId, { manage: true });
      if (!access) return;
      await removeAllocation({
        schoolId,
        examinationId,
        allocationId,
        actorUserId: req.appUser!.id,
      });
      const detail = await getExaminationDetail({
        schoolId,
        examinationId,
        viewer: managerView(req.appUser!.id),
      });
      res.json(RemoveExaminationAllocationResponse.parse(detail.examination.classes));
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

router.get(
  "/schools/:schoolId/examinations/:examinationId/classes/:classId/mark-entry-access",
  ...guards,
  async (req, res): Promise<void> => {
    const params = GetMarkEntryAccessParams.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    try {
      const access = await resolveAccess(req, res, params.data.schoolId, { manage: false });
      if (!access) return;
      const { decision, exam } = await authorizeMarkEntry({
        ...params.data,
        userId: req.appUser!.id,
      });
      if (!decision.allowed) {
        res.status(403).json({
          error: decision.message,
          code: decision.code,
          phase: decision.phase,
        });
        return;
      }
      res.json(
        GetMarkEntryAccessResponse.parse({
          allowed: true,
          phase: decision.phase,
          markEntryOpensAt: exam.markEntryOpensAt,
          markEntryClosesAt: exam.markEntryClosesAt,
        }),
      );
    } catch (error) {
      sendError(req, res, error);
    }
  },
);

export default router;
