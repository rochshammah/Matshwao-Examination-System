import { Router, type IRouter } from "express";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  GetDashboardActivityQueryParams,
  GetDashboardActivityResponse,
  GetDashboardSummaryResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  membershipsTable,
  notificationsTable,
  schoolsTable,
  usersTable,
} from "@workspace/db";
import {
  getAccessibleSchoolIds,
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";

const router: IRouter = Router();

router.get(
  "/dashboard/summary",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const user = req.appUser!;
    const accessibleSchoolIds =
      user.platformRole === "platform_admin"
        ? null
        : await getAccessibleSchoolIds(user);

    if (accessibleSchoolIds && accessibleSchoolIds.length === 0) {
      res.status(403).json({ error: "No active school access is assigned." });
      return;
    }

    const schoolCountQuery = accessibleSchoolIds
      ? db
          .select({ value: count() })
          .from(schoolsTable)
          .where(inArray(schoolsTable.id, accessibleSchoolIds))
      : db.select({ value: count() }).from(schoolsTable);
    const activeSchoolCountQuery = accessibleSchoolIds
      ? db
          .select({ value: count() })
          .from(schoolsTable)
          .where(
            and(
              inArray(schoolsTable.id, accessibleSchoolIds),
              eq(schoolsTable.status, "active"),
            ),
          )
      : db
          .select({ value: count() })
          .from(schoolsTable)
          .where(eq(schoolsTable.status, "active"));

    const [schoolCountRows, activeSchoolCountRows, unreadRows] =
      await Promise.all([
        schoolCountQuery,
        activeSchoolCountQuery,
        db
          .select({ value: count() })
          .from(notificationsTable)
          .where(
            and(
              eq(notificationsTable.userId, user.id),
              isNull(notificationsTable.readAt),
            ),
          ),
      ]);
    const schoolCount = schoolCountRows[0]?.value ?? 0;
    const activeSchoolCount = activeSchoolCountRows[0]?.value ?? 0;

    let userCount: number;
    let pendingAccountCount: number;
    if (!accessibleSchoolIds) {
      const [allUserRows, pendingUserRows] = await Promise.all([
        db.select({ value: count() }).from(usersTable),
        db
          .select({ value: count() })
          .from(usersTable)
          .where(eq(usersTable.status, "pending")),
      ]);
      userCount = Number(allUserRows[0]?.value ?? 0);
      pendingAccountCount = Number(pendingUserRows[0]?.value ?? 0);
    } else {
      const members = await db
        .select({ userId: membershipsTable.userId })
        .from(membershipsTable)
        .where(inArray(membershipsTable.schoolId, accessibleSchoolIds));
      const userIds = [...new Set(members.map((member) => member.userId))];
      if (userIds.length === 0) {
        userCount = 0;
        pendingAccountCount = 0;
      } else {
        const [scopedUserRows, scopedPendingUserRows] = await Promise.all([
            db
              .select({ value: count() })
              .from(usersTable)
              .where(inArray(usersTable.id, userIds)),
            db
              .select({ value: count() })
              .from(usersTable)
              .where(
                and(
                  inArray(usersTable.id, userIds),
                  eq(usersTable.status, "pending"),
                ),
              ),
          ]);
        userCount = Number(scopedUserRows[0]?.value ?? 0);
        pendingAccountCount = Number(scopedPendingUserRows[0]?.value ?? 0);
      }
    }

    res.json(
      GetDashboardSummaryResponse.parse({
        role:
          user.platformRole ??
          (await getPrimarySchoolRole(user.id)) ??
          "teacher",
        schoolCount: Number(schoolCount),
        activeSchoolCount: Number(activeSchoolCount),
        userCount,
        pendingAccountCount,
        unreadNotificationCount: Number(unreadRows[0]?.value ?? 0),
        generatedAt: new Date().toISOString(),
      }),
    );
  },
);

router.get(
  "/dashboard/activity",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedQuery = GetDashboardActivityQueryParams.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: parsedQuery.error.message });
      return;
    }

    const user = req.appUser!;
    const schoolIds =
      user.platformRole === "platform_admin"
        ? null
        : await getAccessibleSchoolIds(user);
    if (schoolIds && schoolIds.length === 0) {
      res.status(403).json({ error: "No active school access is assigned." });
      return;
    }

    const rows = await db
      .select({
        id: auditLogsTable.id,
        action: auditLogsTable.action,
        targetType: auditLogsTable.targetType,
        targetName: auditLogsTable.targetName,
        createdAt: auditLogsTable.createdAt,
        actorName: usersTable.fullName,
        schoolName: schoolsTable.name,
      })
      .from(auditLogsTable)
      .leftJoin(usersTable, eq(usersTable.id, auditLogsTable.actorUserId))
      .leftJoin(schoolsTable, eq(schoolsTable.id, auditLogsTable.schoolId))
      .where(
        schoolIds
          ? inArray(auditLogsTable.schoolId, schoolIds)
          : undefined,
      )
      .orderBy(desc(auditLogsTable.createdAt))
      .limit(parsedQuery.data.limit);

    res.json(
      GetDashboardActivityResponse.parse(
        rows.map((row) => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
        })),
      ),
    );
  },
);

async function getPrimarySchoolRole(
  userId: string,
): Promise<"super_teacher" | "teacher" | "hod" | null> {
  const [membership] = await db
    .select({ role: membershipsTable.role })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.isActive, true),
      ),
    )
    .limit(1);
  return membership?.role ?? null;
}

export default router;
