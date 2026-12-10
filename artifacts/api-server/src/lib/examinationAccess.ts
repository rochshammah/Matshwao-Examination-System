import type { Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, membershipsTable, schoolsTable } from "@workspace/db";
import { ExaminationError } from "./examinationErrors";
import type { ExaminationViewer } from "./examinationQueries";
import { SCHOOL_TIMEZONE } from "./examinationWindow";

export type Access = { viewer: ExaminationViewer; timezone: string };

/**
 * Resolves what the signed-in user may do in the school named in the URL.
 * School scope always comes from the verified membership, never the request body.
 */
export async function resolveAccess(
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

export function sendError(req: Request, res: Response, error: unknown) {
  if (error instanceof ExaminationError) {
    res.status(error.status).json({ error: error.message, ...(error.details ?? {}) });
    return;
  }
  req.log.error({ err: error }, "Examination request failed");
  res.status(500).json({ error: "Something went wrong. Please try again." });
}

export function badRequest(res: Response, ...errors: Array<{ message: string } | undefined>) {
  res.status(400).json({ error: errors.find(Boolean)?.message ?? "Invalid request." });
}

