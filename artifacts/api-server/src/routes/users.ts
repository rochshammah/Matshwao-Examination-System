import { Router, type IRouter } from "express";
import { and, count, eq, ilike, inArray, or } from "drizzle-orm";
import {
  GetUsersQueryParams,
  GetUsersResponse,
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
      UpdateUserStatusResponse.parse(await serializeUser(updatedUser)),
    );
  },
);

export default router;
