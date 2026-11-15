import { Router, type IRouter } from "express";
import { and, count, eq, ilike, inArray, or } from "drizzle-orm";
import {
  GetUsersQueryParams,
  GetUsersResponse,
  UpdateSchoolMemberStatusBody,
  UpdateSchoolMemberStatusParams,
  UpdateSchoolMemberStatusResponse,
  UpdateUserStatusBody,
  UpdateUserStatusParams,
  UpdateUserStatusResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  membershipsTable,
  schoolsTable,
  usersTable,
} from "@workspace/db";
import {
  canManageSchool,
  loadCurrentUser,
  requireActiveAccount,
  requirePlatformAdmin,
  requireSameOrigin,
} from "../middlewares/appAuth";
import { canAccessSchoolScope } from "../lib/authorization";
import { serializeUser, serializeUsers } from "../lib/serializers";

const router: IRouter = Router();

router.get(
  "/users",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedQuery = GetUsersQueryParams.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: parsedQuery.error.message });
      return;
    }

    const currentUser = req.appUser!;
    const isPlatformAdmin = currentUser.platformRole === "platform_admin";
    let scopedSchoolIds: string[] | undefined;

    if (isPlatformAdmin) {
      if (parsedQuery.data.schoolId) {
        scopedSchoolIds = [parsedQuery.data.schoolId];
      }
    } else {
      const manageableSchools = await db
        .select({ schoolId: membershipsTable.schoolId })
        .from(membershipsTable)
        .innerJoin(schoolsTable, eq(schoolsTable.id, membershipsTable.schoolId))
        .where(
          and(
            eq(membershipsTable.userId, currentUser.id),
            eq(membershipsTable.role, "super_teacher"),
            eq(membershipsTable.isActive, true),
            eq(schoolsTable.status, "active"),
          ),
        );
      const manageableIds = [
        ...new Set(manageableSchools.map((membership) => membership.schoolId)),
      ];
      if (manageableIds.length === 0) {
        res.status(403).json({ error: "School administrator permission required." });
        return;
      }
      if (
        !canAccessSchoolScope(
          currentUser.platformRole,
          parsedQuery.data.schoolId ?? null,
          manageableIds,
        )
      ) {
        res.status(403).json({ error: "You cannot view users from that school." });
        return;
      }
      scopedSchoolIds = parsedQuery.data.schoolId
        ? [parsedQuery.data.schoolId]
        : manageableIds;
    }

    let scopedUserIds: string[] | undefined;
    if (scopedSchoolIds) {
      const scopedMembers = await db
        .select({ userId: membershipsTable.userId })
        .from(membershipsTable)
        .where(inArray(membershipsTable.schoolId, scopedSchoolIds));
      scopedUserIds = [...new Set(scopedMembers.map((member) => member.userId))];
      if (scopedUserIds.length === 0) {
        res.json(GetUsersResponse.parse([]));
        return;
      }
    }

    const conditions = [];
    if (scopedUserIds) conditions.push(inArray(usersTable.id, scopedUserIds));
    if (parsedQuery.data.status) {
      conditions.push(eq(usersTable.status, parsedQuery.data.status));
    }
    const search = parsedQuery.data.search?.trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(ilike(usersTable.email, pattern), ilike(usersTable.fullName, pattern))!,
      );
    }

    const users = await db
      .select()
      .from(usersTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(usersTable.createdAt);

    const response = await serializeUsers(users, scopedSchoolIds);
    res.json(GetUsersResponse.parse(response));
  },
);

router.patch(
  "/users/:userId/status",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  requirePlatformAdmin,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateUserStatusParams.safeParse(req.params);
    const parsedBody = UpdateUserStatusBody.safeParse(req.body);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.message });
      return;
    }

    const [target] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, parsedParams.data.userId))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    if (parsedBody.data.status === "active") {
      if (!target.emailVerifiedAt) {
        res.status(400).json({
          error: "This account cannot be activated until its email is verified.",
        });
        return;
      }
      const [{ membershipCount }] = await db
        .select({ membershipCount: count() })
        .from(membershipsTable)
        .where(
          and(
            eq(membershipsTable.userId, target.id),
            eq(membershipsTable.isActive, true),
          ),
        );
      if (membershipCount === 0 && !target.platformRole) {
        res.status(400).json({
          error: "Assign a school role before activating this account.",
        });
        return;
      }
    }

    if (
      target.platformRole === "platform_admin" &&
      parsedBody.data.status !== "active"
    ) {
      const [{ activeAdmins }] = await db
        .select({ activeAdmins: count() })
        .from(usersTable)
        .where(
          and(
            eq(usersTable.platformRole, "platform_admin"),
            eq(usersTable.status, "active"),
          ),
        );
      if (activeAdmins <= 1) {
        res.status(400).json({
          error: "The last active platform administrator cannot be disabled.",
        });
        return;
      }
    }

    const [updatedUser] = await db
      .update(usersTable)
      .set({ status: parsedBody.data.status })
      .where(eq(usersTable.id, target.id))
      .returning();
    if (!updatedUser) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    await db.insert(auditLogsTable).values({
      actorUserId: req.appUser!.id,
      action: `user.${parsedBody.data.status}`,
      targetType: "user",
      targetId: updatedUser.id,
      targetName: updatedUser.email,
    });

    res.json(
      UpdateUserStatusResponse.parse(
        await serializeUser(updatedUser, {
          includeInactiveMemberships: true,
          includeMembershipDetails: true,
        }),
      ),
    );
  },
);

router.patch(
  "/schools/:schoolId/members/:userId/status",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateSchoolMemberStatusParams.safeParse(req.params);
    const parsedBody = UpdateSchoolMemberStatusBody.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      res.status(400).json({
        error: parsedParams.error?.message ?? parsedBody.error?.message,
      });
      return;
    }
    const { schoolId, userId } = parsedParams.data;
    const actor = req.appUser!;
    if (!(await canManageSchool(actor, schoolId))) {
      res.status(403).json({ error: "You cannot manage members for this school." });
      return;
    }

    const [membership] = await db
      .select({
        membershipId: membershipsTable.id,
        schoolId: membershipsTable.schoolId,
        schoolName: schoolsTable.name,
        role: membershipsTable.role,
        isActive: membershipsTable.isActive,
        updatedAt: membershipsTable.updatedAt,
        userId: usersTable.id,
        email: usersTable.email,
        status: usersTable.status,
        emailVerifiedAt: usersTable.emailVerifiedAt,
      })
      .from(membershipsTable)
      .innerJoin(schoolsTable, eq(schoolsTable.id, membershipsTable.schoolId))
      .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
      .where(
        and(
          eq(membershipsTable.schoolId, schoolId),
          eq(membershipsTable.userId, userId),
        ),
      )
      .limit(1);
    if (!membership) {
      res.status(404).json({ error: "School membership not found." });
      return;
    }
    if (
      actor.platformRole !== "platform_admin" &&
      membership.role !== "teacher"
    ) {
      res.status(403).json({
        error: "Super Teachers can only change teacher access for their school.",
      });
      return;
    }
    if (parsedBody.data.isActive && !membership.emailVerifiedAt) {
      res.status(400).json({
        error: "The teacher must verify their email before school access is activated.",
      });
      return;
    }
    if (
      parsedBody.data.isActive &&
      (membership.status === "pending" ||
        membership.status === "suspended" ||
        membership.status === "deactivated")
    ) {
      res.status(400).json({
        error: "The account must be active before its school access is activated.",
      });
      return;
    }

    const [updated] = await db
      .update(membershipsTable)
      .set({ isActive: parsedBody.data.isActive, updatedAt: new Date() })
      .where(eq(membershipsTable.id, membership.membershipId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "School membership not found." });
      return;
    }
    await db.insert(auditLogsTable).values({
      actorUserId: actor.id,
      schoolId,
      action: updated.isActive
        ? "school_member.activated"
        : "school_member.deactivated",
      targetType: "school_membership",
      targetId: updated.id,
      targetName: membership.email,
    });
    res.json(
      UpdateSchoolMemberStatusResponse.parse({
        membershipId: updated.id,
        schoolId: membership.schoolId,
        schoolName: membership.schoolName,
        role: membership.role,
        isActive: updated.isActive,
        updatedAt: updated.updatedAt.toISOString(),
      }),
    );
  },
);

export default router;
