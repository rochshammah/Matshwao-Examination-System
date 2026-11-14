import { Router, type IRouter } from "express";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
} from "drizzle-orm";
import {
  UpdateClassStatusBody,
  UpdateClassStatusParams,
  CreateAcademicYearBody,
  CreateAcademicYearParams,
  UpdateDepartmentAssignmentBody,
  UpdateDepartmentAssignmentParams,
  GetAcademicConfigurationParams,
  GetAcademicConfigurationResponse,
  UpdateAcademicYearBody,
  UpdateAcademicYearParams,
  UpdateClassStatusResponse,
  UpdateDepartmentAssignmentResponse,
  UpdateGradeBoundariesBody,
  UpdateGradeBoundariesParams,
  UpdateGradeBoundariesResponse,
  CreateAcademicYearResponse,
  CreateSubjectBody,
  CreateSubjectParams,
  CreateSubjectResponse,
  UpdateAcademicYearResponse,
  UpdateSubjectBody,
  UpdateSubjectParams,
  UpdateSubjectResponse,
} from "@workspace/api-zod";
import {
  academicYearsTable,
  auditLogsTable,
  classesTable,
  db,
  departmentsTable,
  gradeBoundariesTable,
  membershipsTable,
  schoolsTable,
  standardsTable,
  subjectStandardSettingsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";
import {
  canManageSchool,
  getAccessibleSchoolIds,
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";
import { ensureSchoolAcademicDefaults } from "../lib/academicDefaults";
import {
  validateAcademicYearDates,
  validateGradeBoundaries,
  validateSubjectStandardSettings,
} from "../lib/academicValidation";

const router: IRouter = Router();

async function authorizeSchool(
  req: Parameters<typeof loadCurrentUser>[0],
  res: Parameters<typeof loadCurrentUser>[1],
  schoolId: string,
  management: boolean,
): Promise<boolean> {
  const user = req.appUser!;
  if (management) {
    if (!(await canManageSchool(user, schoolId))) {
      res.status(403).json({ error: "Only a Super Teacher can manage this school's academic settings." });
      return false;
    }
  } else if (
    user.platformRole !== "platform_admin" &&
    !(await getAccessibleSchoolIds(user)).includes(schoolId)
  ) {
    res.status(403).json({ error: "You do not have access to this school's academic settings." });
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
    res.status(400).json({ error: "Academic settings are unavailable for a suspended school." });
    return false;
  }
  return true;
}

async function readAcademicConfiguration(schoolId: string) {
  await ensureSchoolAcademicDefaults(schoolId);
  const [
    departmentRows,
    hodCandidates,
    standardRows,
    classRows,
    yearRows,
    subjectRows,
    subjectSettingRows,
    gradeRows,
  ] = await Promise.all([
    db
      .select({
        id: departmentsTable.id,
        name: departmentsTable.name,
        minimumStandard: departmentsTable.minimumStandard,
        maximumStandard: departmentsTable.maximumStandard,
        headOfDepartmentUserId: departmentsTable.headOfDepartmentUserId,
        headOfDepartmentName: usersTable.fullName,
      })
      .from(departmentsTable)
      .leftJoin(
        usersTable,
        eq(departmentsTable.headOfDepartmentUserId, usersTable.id),
      )
      .where(eq(departmentsTable.schoolId, schoolId))
      .orderBy(asc(departmentsTable.minimumStandard)),
    db
      .select({
        id: usersTable.id,
        fullName: usersTable.fullName,
        email: usersTable.email,
      })
      .from(membershipsTable)
      .innerJoin(usersTable, eq(membershipsTable.userId, usersTable.id))
      .where(
        and(
          eq(membershipsTable.schoolId, schoolId),
          eq(membershipsTable.role, "hod"),
          eq(membershipsTable.isActive, true),
          eq(usersTable.status, "active"),
        ),
      )
      .orderBy(asc(usersTable.fullName)),
    db
      .select({
        id: standardsTable.id,
        number: standardsTable.number,
        departmentId: departmentsTable.id,
        departmentName: departmentsTable.name,
      })
      .from(standardsTable)
      .innerJoin(
        departmentsTable,
        eq(standardsTable.departmentId, departmentsTable.id),
      )
      .where(eq(standardsTable.schoolId, schoolId))
      .orderBy(asc(standardsTable.number)),
    db
      .select({
        id: classesTable.id,
        standardId: classesTable.standardId,
        code: classesTable.code,
        isActive: classesTable.isActive,
      })
      .from(classesTable)
      .innerJoin(
        standardsTable,
        eq(classesTable.standardId, standardsTable.id),
      )
      .where(eq(standardsTable.schoolId, schoolId))
      .orderBy(asc(standardsTable.number), asc(classesTable.code)),
    db
      .select()
      .from(academicYearsTable)
      .where(eq(academicYearsTable.schoolId, schoolId))
      .orderBy(desc(academicYearsTable.startsOn)),
    db
      .select()
      .from(subjectsTable)
      .where(eq(subjectsTable.schoolId, schoolId))
      .orderBy(asc(subjectsTable.name)),
    db
      .select({
        subjectId: subjectStandardSettingsTable.subjectId,
        standardId: subjectStandardSettingsTable.standardId,
        standardNumber: standardsTable.number,
        maximumMarks: subjectStandardSettingsTable.maximumMarks,
      })
      .from(subjectStandardSettingsTable)
      .innerJoin(
        standardsTable,
        eq(subjectStandardSettingsTable.standardId, standardsTable.id),
      )
      .where(eq(subjectStandardSettingsTable.schoolId, schoolId))
      .orderBy(asc(standardsTable.number)),
    db
      .select()
      .from(gradeBoundariesTable)
      .where(eq(gradeBoundariesTable.schoolId, schoolId)),
  ]);

  const classesByStandard = new Map<
    string,
    Array<{ id: string; code: string; isActive: boolean }>
  >();
  for (const row of classRows) {
    const classes = classesByStandard.get(row.standardId) ?? [];
    classes.push({ id: row.id, code: row.code, isActive: row.isActive });
    classesByStandard.set(row.standardId, classes);
  }

  const settingsBySubject = new Map<
    string,
    Array<{ standardId: string; standardNumber: number; maximumMarks: number }>
  >();
  for (const row of subjectSettingRows) {
    const settings = settingsBySubject.get(row.subjectId) ?? [];
    settings.push({
      standardId: row.standardId,
      standardNumber: row.standardNumber,
      maximumMarks: Number(row.maximumMarks),
    });
    settingsBySubject.set(row.subjectId, settings);
  }

  return {
    schoolId,
    departments: departmentRows,
    hodCandidates,
    standards: standardRows.map((standard) => ({
      ...standard,
      classes: classesByStandard.get(standard.id) ?? [],
    })),
    academicYears: yearRows.map((year) => ({
      id: year.id,
      name: year.name,
      startsOn: year.startsOn,
      endsOn: year.endsOn,
      status: year.status,
      createdAt: year.createdAt.toISOString(),
    })),
    subjects: subjectRows.map((subject) => ({
      id: subject.id,
      name: subject.name,
      code: subject.code,
      isActive: subject.isActive,
      isCapa: subject.isCapa,
      includeInOverall: subject.includeInOverall,
      standardSettings: settingsBySubject.get(subject.id) ?? [],
    })),
    gradeBoundaries: gradeRows
      .map((boundary) => ({
        grade: boundary.grade,
        minimumPercent: Number(boundary.minimumPercent),
      }))
      .sort((a, b) => a.grade.localeCompare(b.grade)),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

router.get(
  "/academic/schools/:schoolId/configuration",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = GetAcademicConfigurationParams.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    if (
      !(await authorizeSchool(req, res, parsedParams.data.schoolId, false))
    ) {
      return;
    }
    res.json(
      GetAcademicConfigurationResponse.parse(
        await readAcademicConfiguration(parsedParams.data.schoolId),
      ),
    );
  },
);

router.patch(
  "/academic/schools/:schoolId/departments/:departmentId",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateDepartmentAssignmentParams.safeParse(req.params);
    const parsedBody = UpdateDepartmentAssignmentBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, departmentId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;

    const { headOfDepartmentUserId } = parsedBody.data;
    if (headOfDepartmentUserId) {
      const [candidate] = await db
        .select({ id: membershipsTable.id })
        .from(membershipsTable)
        .innerJoin(usersTable, eq(membershipsTable.userId, usersTable.id))
        .where(
          and(
            eq(membershipsTable.schoolId, schoolId),
            eq(membershipsTable.userId, headOfDepartmentUserId),
            eq(membershipsTable.role, "hod"),
            eq(membershipsTable.isActive, true),
            eq(usersTable.status, "active"),
          ),
        )
        .limit(1);
      if (!candidate) {
        res.status(400).json({
          error: "Choose an active HOD from this school.",
        });
        return;
      }
    }

    const [department] = await db
      .select({ id: departmentsTable.id, name: departmentsTable.name })
      .from(departmentsTable)
      .where(
        and(
          eq(departmentsTable.id, departmentId),
          eq(departmentsTable.schoolId, schoolId),
        ),
      )
      .limit(1);
    if (!department) {
      res.status(404).json({ error: "Department not found." });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(departmentsTable)
        .set({ headOfDepartmentUserId })
        .where(eq(departmentsTable.id, departmentId));
      await tx.insert(auditLogsTable).values({
        actorUserId: req.appUser!.id,
        schoolId,
        action: "academic.department.hod_updated",
        targetType: "department",
        targetId: departmentId,
        targetName: department.name,
      });
    });
    res.json(
      UpdateDepartmentAssignmentResponse.parse(
        await readAcademicConfiguration(schoolId),
      ),
    );
  },
);

router.patch(
  "/academic/schools/:schoolId/classes/:classId",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateClassStatusParams.safeParse(req.params);
    const parsedBody = UpdateClassStatusBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, classId } = parsedParams.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;

    const [schoolClass] = await db
      .select({
        id: classesTable.id,
        code: classesTable.code,
        number: standardsTable.number,
      })
      .from(classesTable)
      .innerJoin(
        standardsTable,
        eq(classesTable.standardId, standardsTable.id),
      )
      .where(
        and(
          eq(classesTable.id, classId),
          eq(standardsTable.schoolId, schoolId),
        ),
      )
      .limit(1);
    if (!schoolClass) {
      res.status(404).json({ error: "Class not found." });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(classesTable)
        .set({ isActive: parsedBody.data.isActive })
        .where(eq(classesTable.id, classId));
      await tx.insert(auditLogsTable).values({
        actorUserId: req.appUser!.id,
        schoolId,
        action: parsedBody.data.isActive
          ? "academic.class.activated"
          : "academic.class.deactivated",
        targetType: "class",
        targetId: classId,
        targetName: `Standard ${schoolClass.number}${schoolClass.code}`,
      });
    });
    res.json(
      UpdateClassStatusResponse.parse(
        await readAcademicConfiguration(schoolId),
      ),
    );
  },
);

router.post(
  "/academic/schools/:schoolId/academic-years",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = CreateAcademicYearParams.safeParse(req.params);
    const parsedBody = CreateAcademicYearBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    const input = {
      ...parsedBody.data,
      startsOn: dateOnly(parsedBody.data.startsOn),
      endsOn: dateOnly(parsedBody.data.endsOn),
    };
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const dateError = validateAcademicYearDates(input.startsOn, input.endsOn);
    if (dateError) {
      res.status(400).json({ error: dateError });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        if (input.status === "active") {
          await tx
            .update(academicYearsTable)
            .set({ status: "closed" })
            .where(
              and(
                eq(academicYearsTable.schoolId, schoolId),
                eq(academicYearsTable.status, "active"),
              ),
            );
        }
        const [created] = await tx
          .insert(academicYearsTable)
          .values({ schoolId, ...input })
          .returning();
        if (!created) throw new Error("Academic year creation returned no row.");
        await tx.insert(auditLogsTable).values({
          actorUserId: req.appUser!.id,
          schoolId,
          action: "academic_year.created",
          targetType: "academic_year",
          targetId: created.id,
          targetName: created.name,
        });
        return created;
      });
      res
        .status(201)
        .json(
          CreateAcademicYearResponse.parse(
            await readAcademicConfiguration(schoolId),
          ),
        );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ error: "That academic year already exists." });
        return;
      }
      req.log.error({ err: error }, "Unable to create academic year");
      res.status(500).json({ error: "Unable to create the academic year." });
    }
  },
);

router.patch(
  "/academic/schools/:schoolId/academic-years/:academicYearId",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateAcademicYearParams.safeParse(req.params);
    const parsedBody = UpdateAcademicYearBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, academicYearId } = parsedParams.data;
    const input = {
      ...parsedBody.data,
      startsOn: dateOnly(parsedBody.data.startsOn),
      endsOn: dateOnly(parsedBody.data.endsOn),
    };
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const dateError = validateAcademicYearDates(input.startsOn, input.endsOn);
    if (dateError) {
      res.status(400).json({ error: dateError });
      return;
    }
    const [existingYear] = await db
      .select({ id: academicYearsTable.id })
      .from(academicYearsTable)
      .where(
        and(
          eq(academicYearsTable.id, academicYearId),
          eq(academicYearsTable.schoolId, schoolId),
        ),
      )
      .limit(1);
    if (!existingYear) {
      res.status(404).json({ error: "Academic year not found." });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        if (input.status === "active") {
          await tx
            .update(academicYearsTable)
            .set({ status: "closed" })
            .where(
              and(
                eq(academicYearsTable.schoolId, schoolId),
                eq(academicYearsTable.status, "active"),
              ),
            );
        }
        const [updatedYear] = await tx
          .update(academicYearsTable)
          .set(input)
          .where(
            and(
              eq(academicYearsTable.id, academicYearId),
              eq(academicYearsTable.schoolId, schoolId),
            ),
          )
          .returning();
        if (!updatedYear) throw new Error("Academic year update returned no row.");
        await tx.insert(auditLogsTable).values({
          actorUserId: req.appUser!.id,
          schoolId,
          action: "academic_year.updated",
          targetType: "academic_year",
          targetId: updatedYear.id,
          targetName: updatedYear.name,
        });
      });
      res.json(
        UpdateAcademicYearResponse.parse(
          await readAcademicConfiguration(schoolId),
        ),
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ error: "That academic year already exists." });
        return;
      }
      req.log.error({ err: error }, "Unable to update academic year");
      res.status(500).json({ error: "Unable to update the academic year." });
    }
  },
);

router.post(
  "/academic/schools/:schoolId/subjects",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = CreateSubjectParams.safeParse(req.params);
    const parsedBody = CreateSubjectBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    const input = parsedBody.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const settingsError = validateSubjectStandardSettings(input.standardSettings);
    if (settingsError) {
      res.status(400).json({ error: settingsError });
      return;
    }
    const standardError = await validateStandardAssignments(
      schoolId,
      input.standardSettings.map((setting) => setting.standardId),
    );
    if (standardError) {
      res.status(400).json({ error: standardError });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        const [subject] = await tx
          .insert(subjectsTable)
          .values({ schoolId, ...input })
          .returning();
        if (!subject) throw new Error("Subject creation returned no row.");
        if (input.standardSettings.length > 0) {
          await tx.insert(subjectStandardSettingsTable).values(
            input.standardSettings.map((setting) => ({
              schoolId,
              subjectId: subject.id,
              standardId: setting.standardId,
              maximumMarks: setting.maximumMarks.toFixed(2),
            })),
          );
        }
        await tx.insert(auditLogsTable).values({
          actorUserId: req.appUser!.id,
          schoolId,
          action: "academic.subject.created",
          targetType: "subject",
          targetId: subject.id,
          targetName: subject.name,
        });
      });
      res
        .status(201)
        .json(
          CreateSubjectResponse.parse(
            await readAcademicConfiguration(schoolId),
          ),
        );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ error: "A subject with that name already exists." });
        return;
      }
      req.log.error({ err: error }, "Unable to create subject");
      res.status(500).json({ error: "Unable to create the subject." });
    }
  },
);

router.patch(
  "/academic/schools/:schoolId/subjects/:subjectId",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateSubjectParams.safeParse(req.params);
    const parsedBody = UpdateSubjectBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, subjectId } = parsedParams.data;
    const input = parsedBody.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const settingsError = validateSubjectStandardSettings(input.standardSettings);
    if (settingsError) {
      res.status(400).json({ error: settingsError });
      return;
    }
    const standardError = await validateStandardAssignments(
      schoolId,
      input.standardSettings.map((setting) => setting.standardId),
    );
    if (standardError) {
      res.status(400).json({ error: standardError });
      return;
    }
    const [existingSubject] = await db
      .select({ id: subjectsTable.id })
      .from(subjectsTable)
      .where(
        and(
          eq(subjectsTable.id, subjectId),
          eq(subjectsTable.schoolId, schoolId),
        ),
      )
      .limit(1);
    if (!existingSubject) {
      res.status(404).json({ error: "Subject not found." });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(subjectsTable)
          .set(input)
          .where(
            and(
              eq(subjectsTable.id, subjectId),
              eq(subjectsTable.schoolId, schoolId),
            ),
          )
          .returning();
        if (!updated) throw new Error("Subject update returned no row.");
        await tx
          .delete(subjectStandardSettingsTable)
          .where(
            and(
              eq(subjectStandardSettingsTable.schoolId, schoolId),
              eq(subjectStandardSettingsTable.subjectId, subjectId),
            ),
          );
        if (input.standardSettings.length > 0) {
          await tx.insert(subjectStandardSettingsTable).values(
            input.standardSettings.map((setting) => ({
              schoolId,
              subjectId,
              standardId: setting.standardId,
              maximumMarks: setting.maximumMarks.toFixed(2),
            })),
          );
        }
        await tx.insert(auditLogsTable).values({
          actorUserId: req.appUser!.id,
          schoolId,
          action: "academic.subject.updated",
          targetType: "subject",
          targetId: subjectId,
          targetName: updated.name,
        });
      });
      res.json(
        UpdateSubjectResponse.parse(
          await readAcademicConfiguration(schoolId),
        ),
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ error: "A subject with that name already exists." });
        return;
      }
      req.log.error({ err: error }, "Unable to update subject");
      res.status(500).json({ error: "Unable to update the subject." });
    }
  },
);

router.put(
  "/academic/schools/:schoolId/grade-boundaries",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateGradeBoundariesParams.safeParse(req.params);
    const parsedBody = UpdateGradeBoundariesBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId } = parsedParams.data;
    const { boundaries } = parsedBody.data;
    if (!(await authorizeSchool(req, res, schoolId, true))) return;
    const boundaryError = validateGradeBoundaries(boundaries);
    if (boundaryError) {
      res.status(400).json({ error: boundaryError });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(gradeBoundariesTable)
        .where(eq(gradeBoundariesTable.schoolId, schoolId));
      await tx.insert(gradeBoundariesTable).values(
        boundaries.map((boundary) => ({
          schoolId,
          grade: boundary.grade,
          minimumPercent: boundary.minimumPercent.toFixed(2),
        })),
      );
      await tx.insert(auditLogsTable).values({
        actorUserId: req.appUser!.id,
        schoolId,
        action: "academic.grading.updated",
        targetType: "grading_configuration",
        targetName: "Grade boundaries A–U",
      });
    });
    res.json(
      UpdateGradeBoundariesResponse.parse(
        await readAcademicConfiguration(schoolId),
      ),
    );
  },
);

async function validateStandardAssignments(
  schoolId: string,
  standardIds: string[],
): Promise<string | null> {
  if (standardIds.length === 0) return null;
  const standards = await db
    .select({ id: standardsTable.id })
    .from(standardsTable)
    .where(
      and(
        eq(standardsTable.schoolId, schoolId),
        inArray(standardsTable.id, standardIds),
      ),
    );
  return standards.length === standardIds.length
    ? null
    : "Choose standards from this school only.";
}

export default router;
