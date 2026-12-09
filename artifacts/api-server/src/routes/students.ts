import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  ConfirmStudentPromotionBody,
  ConfirmStudentPromotionParams,
  ConfirmStudentPromotionResponse,
  CreateStudentBody,
  CreateStudentParams,
  CreateStudentResponse,
  FindPossibleStudentMatchesBody,
  FindPossibleStudentMatchesParams,
  FindPossibleStudentMatchesResponse,
  GetPromotionPreviewQueryParams,
  GetPromotionPreviewResponse,
  GetStudentHistoryParams,
  GetStudentHistoryResponse,
  GetStudentsQueryParams,
  GetStudentsResponse,
  TransferStudentBody,
  TransferStudentParams,
  TransferStudentResponse,
  UpdateStudentBody,
  UpdateStudentParams,
  UpdateStudentResponse,
} from "@workspace/api-zod";
import {
  academicYearsTable,
  db,
  schoolsTable,
} from "@workspace/db";
import {
  canManageSchool,
  getAccessibleSchoolIds,
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";
import {
  StudentLifecycleError,
  confirmStudentProgression,
  createStudentWithEnrollment,
  getStudentPromotionPreview,
  transferStudentClass,
  updateStudentProfile,
} from "../lib/studentMutations";
import {
  findPossibleStudentMatches,
} from "../lib/studentMatching";
import {
  getStudentHistory,
  getStudentPage,
} from "../lib/studentQueries";

const router: IRouter = Router();

function dateOnly(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

async function authorizeSchool(
  req: Parameters<typeof loadCurrentUser>[0],
  res: Parameters<typeof loadCurrentUser>[1],
  schoolId: string,
  management: boolean,
): Promise<boolean> {
  const user = req.appUser!;
  if (management) {
    if (!(await canManageSchool(user, schoolId))) {
      res.status(403).json({
        error: "Only a Super Teacher or platform administrator can manage students.",
      });
      return false;
    }
  } else if (
    user.platformRole !== "platform_admin" &&
    !(await getAccessibleSchoolIds(user)).includes(schoolId)
  ) {
    res.status(403).json({ error: "You do not have access to this school's students." });
    return false;
  }

  const [school] = await db
    .select({ id: schoolsTable.id, status: schoolsTable.status })
    .from(schoolsTable)
    .where(eq(schoolsTable.id, schoolId))
    .limit(1);
  if (!school) {
    res.status(404).json({ error: "School not found." });
    return false;
  }
  if (school.status !== "active") {
    res.status(400).json({ error: "Student records are unavailable for a suspended school." });
    return false;
  }
  return true;
}

function postgresCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return postgresCode(error.cause);
  return undefined;
}

function respondStudentError(
  res: Parameters<typeof authorizeSchool>[1],
  error: unknown,
): boolean {
  if (error instanceof StudentLifecycleError) {
    res.status(error.statusCode).json({ error: error.message });
    return true;
  }
  if (postgresCode(error) === "23505") {
    res.status(409).json({ error: "That student number or yearly enrolment already exists." });
    return true;
  }
  return false;
}

router.get(
  "/students",
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsed = GetStudentsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const schoolId = parsed.data.schoolId;
    if (!(await authorizeSchool(req, res, schoolId, false))) return;
    if (parsed.data.academicYearId) {
      const [year] = await db
        .select({ id: academicYearsTable.id })
        .from(academicYearsTable)
        .where(
          and(
            eq(academicYearsTable.id, parsed.data.academicYearId),
            eq(academicYearsTable.schoolId, schoolId),
          ),
        )
        .limit(1);
      if (!year) {
        res.status(404).json({ error: "Academic year not found in this school." });
        return;
      }
    }
    const result = await getStudentPage({
      schoolId,
      search: parsed.data.search,
      academicYearId: parsed.data.academicYearId,
      status: parsed.data.status,
      limit: parsed.data.limit ?? 50,
      offset: parsed.data.offset ?? 0,
    });
    res.json(GetStudentsResponse.parse(result));
  },
);

router.post(
  "/schools/:schoolId/student-duplicate-check",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = FindPossibleStudentMatchesParams.safeParse(req.params);
    const parsedBody = FindPossibleStudentMatchesBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const matches = await findPossibleStudentMatches(
      schoolId,
      {
        ...parsedBody.data,
        dateOfBirth: dateOnly(parsedBody.data.dateOfBirth),
      },
    );
    res.json(FindPossibleStudentMatchesResponse.parse(matches));
  },
);

router.post(
  "/schools/:schoolId/students",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = CreateStudentParams.safeParse(req.params);
    const parsedBody = CreateStudentBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;

    const {
      confirmedPossibleDuplicate = false,
      dateOfBirth,
      enrolledOn,
      ...studentInput
    } = parsedBody.data;
    const matchInput = {
      fullName: studentInput.fullName,
      studentNumber: studentInput.studentNumber,
      dateOfBirth: dateOnly(dateOfBirth),
    };
    const matches = await findPossibleStudentMatches(schoolId, matchInput);
    if (matches.length && !confirmedPossibleDuplicate) {
      res.status(409).json({
        error: "Review the possible matches before creating another student profile.",
        possibleMatches: matches,
      });
      return;
    }
    try {
      const result = await createStudentWithEnrollment({
        schoolId,
        actorUserId: req.appUser!.id,
        ...studentInput,
        dateOfBirth: dateOnly(dateOfBirth),
        enrolledOn: dateOnly(enrolledOn)!,
      });
      res.status(201).json(CreateStudentResponse.parse(result));
    } catch (error) {
      if (respondStudentError(res, error)) return;
      req.log.error({ err: error, schoolId }, "Unable to create student");
      res.status(500).json({ error: "Unable to create the student profile." });
    }
  },
);

router.get(
  "/schools/:schoolId/students/:studentId",
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = GetStudentHistoryParams.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    const { schoolId, studentId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, false))) return;
    const history = await getStudentHistory(schoolId, studentId, undefined, {
      includeUnpublishedResults: await canManageSchool(req.appUser!, schoolId),
    });
    if (!history) {
      res.status(404).json({ error: "Student not found." });
      return;
    }
    res.json(GetStudentHistoryResponse.parse(history));
  },
);

router.patch(
  "/schools/:schoolId/students/:studentId",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateStudentParams.safeParse(req.params);
    const parsedBody = UpdateStudentBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, studentId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    try {
      const updated = await updateStudentProfile({
        schoolId,
        studentId,
        actorUserId: req.appUser!.id,
        ...parsedBody.data,
        dateOfBirth: dateOnly(parsedBody.data.dateOfBirth),
      });
      res.json(UpdateStudentResponse.parse(updated));
    } catch (error) {
      if (respondStudentError(res, error)) return;
      req.log.error({ err: error, schoolId, studentId }, "Unable to update student");
      res.status(500).json({ error: "Unable to update the student profile." });
    }
  },
);

router.post(
  "/schools/:schoolId/students/:studentId/transfers",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = TransferStudentParams.safeParse(req.params);
    const parsedBody = TransferStudentBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, studentId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    try {
      const history = await transferStudentClass({
        schoolId,
        studentId,
        actorUserId: req.appUser!.id,
        academicYearId: parsedBody.data.academicYearId,
        classId: parsedBody.data.classId,
        effectiveOn: dateOnly(parsedBody.data.effectiveOn)!,
        reason: parsedBody.data.reason,
      });
      res.json(TransferStudentResponse.parse(history));
    } catch (error) {
      if (respondStudentError(res, error)) return;
      req.log.error({ err: error, schoolId, studentId }, "Unable to transfer student");
      res.status(500).json({ error: "Unable to record the class transfer." });
    }
  },
);

router.get(
  "/promotion-preview",
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsed = GetPromotionPreviewQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const { schoolId, sourceAcademicYearId, targetAcademicYearId } = parsed.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    try {
      const preview = await getStudentPromotionPreview({
        schoolId,
        sourceAcademicYearId,
        targetAcademicYearId,
      });
      res.json(GetPromotionPreviewResponse.parse(preview));
    } catch (error) {
      if (respondStudentError(res, error)) return;
      req.log.error({ err: error, schoolId }, "Unable to prepare student promotion preview");
      res.status(500).json({ error: "Unable to prepare the progression preview." });
    }
  },
);

router.post(
  "/schools/:schoolId/promotions",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = ConfirmStudentPromotionParams.safeParse(req.params);
    const parsedBody = ConfirmStudentPromotionBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    try {
      const result = await confirmStudentProgression({
        schoolId,
        actorUserId: req.appUser!.id,
        ...parsedBody.data,
      });
      res.json(ConfirmStudentPromotionResponse.parse(result));
    } catch (error) {
      if (respondStudentError(res, error)) return;
      req.log.error({ err: error, schoolId }, "Unable to confirm student progression");
      res.status(500).json({ error: "Unable to confirm the progression changes." });
    }
  },
);

export default router;
