import { randomUUID } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import {
  CreateSchoolBody,
  CreateSchoolResponse,
  GetSchoolsQueryParams,
  GetSchoolsResponse,
  InviteSchoolMemberBody,
  InviteSchoolMemberParams,
  InviteSchoolMemberResponse,
  UpdateSchoolStatusBody,
  UpdateSchoolStatusParams,
  UpdateSchoolStatusResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  invitationsTable,
  membershipsTable,
  schoolSettingsTable,
  schoolsTable,
  usersTable,
} from "@workspace/db";
import {
  canManageSchool,
  getAccessibleSchoolIds,
  loadCurrentUser,
  requireActiveAccount,
  requirePlatformAdmin,
  requireSameOrigin,
} from "../middlewares/appAuth";
import { initializeSchoolAcademicDefaults } from "../lib/academicDefaults";
import { serializeSchool } from "../lib/serializers";

const router: IRouter = Router();

router.get(
  "/schools",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedQuery = GetSchoolsQueryParams.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: parsedQuery.error.message });
      return;
    }

    const user = req.appUser!;
    const conditions = [];
    if (user.platformRole !== "platform_admin") {
      const schoolIds = await getAccessibleSchoolIds(user);
      if (schoolIds.length === 0) {
        res.status(403).json({ error: "No active school access is assigned." });
        return;
      }
      conditions.push(inArray(schoolsTable.id, schoolIds));
    }
    if (parsedQuery.data.status) {
      conditions.push(eq(schoolsTable.status, parsedQuery.data.status));
    }
    const search = parsedQuery.data.search?.trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(ilike(schoolsTable.name, pattern), ilike(schoolsTable.slug, pattern))!,
      );
    }

    const rows = await db
      .select()
      .from(schoolsTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(schoolsTable.name));
    const schools = await Promise.all(rows.map(serializeSchool));
    res.json(GetSchoolsResponse.parse(schools));
  },
);

router.post(
  "/schools",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  requirePlatformAdmin,
  async (req, res): Promise<void> => {
    const parsedBody = CreateSchoolBody.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.message });
      return;
    }

    try {
      new Intl.DateTimeFormat("en", { timeZone: parsedBody.data.timezone });
    } catch {
      res.status(400).json({ error: "Enter a valid IANA timezone." });
      return;
    }

    try {
      const school = await db.transaction(async (tx) => {
        const [createdSchool] = await tx
          .insert(schoolsTable)
          .values(parsedBody.data)
          .returning();
        if (!createdSchool) throw new Error("School creation returned no row.");

        await tx.insert(schoolSettingsTable).values({
          schoolId: createdSchool.id,
          timezone: createdSchool.timezone,
        });
        await initializeSchoolAcademicDefaults(tx, createdSchool.id);
        await tx.insert(auditLogsTable).values({
          actorUserId: req.appUser!.id,
          schoolId: createdSchool.id,
          action: "school.created",
          targetType: "school",
          targetId: createdSchool.id,
          targetName: createdSchool.name,
        });
        return createdSchool;
      });

      res
        .status(201)
        .json(CreateSchoolResponse.parse(await serializeSchool(school)));
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(400).json({ error: "That school slug is already in use." });
        return;
      }
      req.log.error({ err: error }, "Unable to create school");
      res.status(500).json({ error: "Unable to create the school." });
    }
  },
);

router.patch(
  "/schools/:schoolId/status",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  requirePlatformAdmin,
  async (req, res): Promise<void> => {
    const parsedParams = UpdateSchoolStatusParams.safeParse(req.params);
    const parsedBody = UpdateSchoolStatusBody.safeParse(req.body);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.message });
      return;
    }

    const [school] = await db
      .update(schoolsTable)
      .set({ status: parsedBody.data.status })
      .where(eq(schoolsTable.id, parsedParams.data.schoolId))
      .returning();
    if (!school) {
      res.status(404).json({ error: "School not found." });
      return;
    }

    await db.insert(auditLogsTable).values({
      actorUserId: req.appUser!.id,
      schoolId: school.id,
      action: `school.${parsedBody.data.status}`,
      targetType: "school",
      targetId: school.id,
      targetName: school.name,
    });

    res.json(
      UpdateSchoolStatusResponse.parse(await serializeSchool(school)),
    );
  },
);

router.post(
  "/schools/:schoolId/members",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = InviteSchoolMemberParams.safeParse(req.params);
    const parsedBody = InviteSchoolMemberBody.safeParse(req.body);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.message });
      return;
    }

    const { schoolId } = parsedParams.data;
    const { email: rawEmail, fullName, role } = parsedBody.data;
    const email = rawEmail.trim().toLowerCase();
    const inviter = req.appUser!;

    if (!(await canManageSchool(inviter, schoolId))) {
      res.status(403).json({ error: "You cannot manage members for this school." });
      return;
    }
    if (
      inviter.platformRole !== "platform_admin" &&
      role === "super_teacher"
    ) {
      res.status(403).json({
        error: "Only a platform administrator can invite a Super Teacher.",
      });
      return;
    }

    const [school] = await db
      .select()
      .from(schoolsTable)
      .where(eq(schoolsTable.id, schoolId))
      .limit(1);
    if (!school) {
      res.status(404).json({ error: "School not found." });
      return;
    }
    if (school.status !== "active") {
      res.status(400).json({ error: "Members cannot be added to a suspended school." });
      return;
    }

    const [existingUser] = await db
      .select()
      .from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${email}`)
      .limit(1);

    if (existingUser) {
      const [existingMembership] = await db
        .select({ id: membershipsTable.id })
        .from(membershipsTable)
        .where(
          and(
            eq(membershipsTable.userId, existingUser.id),
            eq(membershipsTable.schoolId, schoolId),
          ),
        )
        .limit(1);
      if (existingMembership) {
        res.status(409).json({
          error: "This user already has an account or invitation for the school.",
        });
        return;
      }

      if (!existingUser.clerkUserId.startsWith("pending_invite:")) {
        if (
          !existingUser.emailVerifiedAt ||
          existingUser.status === "suspended" ||
          existingUser.status === "deactivated"
        ) {
          res.status(409).json({
            error: "This account is not eligible to join another school.",
          });
          return;
        }

        const [membership] = await db.transaction(async (tx) => {
          const [createdMembership] = await tx
            .insert(membershipsTable)
            .values({
              userId: existingUser.id,
              schoolId,
              role,
              isActive: true,
            })
            .returning();
          await tx
            .update(usersTable)
            .set({ status: "active" })
            .where(eq(usersTable.id, existingUser.id));
          await tx.insert(auditLogsTable).values({
            actorUserId: inviter.id,
            schoolId,
            action: "school_member.added",
            targetType: "school_membership",
            targetId: createdMembership.id,
            targetName: email,
          });
          return [createdMembership];
        });
        const response = {
          id: membership.id,
          email,
          fullName: existingUser.fullName,
          role,
          schoolId,
          status: "active" as const,
          createdAt: new Date().toISOString(),
        };
        res.status(201).json(InviteSchoolMemberResponse.parse(response));
        return;
      }

      const [pendingInvitation] = await db
        .select({ id: invitationsTable.id })
        .from(invitationsTable)
        .where(
          and(
            eq(invitationsTable.email, email),
            eq(invitationsTable.status, "pending"),
          ),
        )
        .limit(1);
      if (!pendingInvitation) {
        res.status(409).json({
          error: "This pending account has no active sign-up invitation.",
        });
        return;
      }

      const created = await createPendingMembership({
        inviterId: inviter.id,
        schoolId,
        userId: existingUser.id,
        email,
        fullName,
        role,
        clerkInvitationId: null,
      });
      res
        .status(201)
        .json(InviteSchoolMemberResponse.parse(created));
      return;
    }

    let clerkInvitationId: string;
    try {
      const clerkInvitation = await clerkClient.invitations.createInvitation({
        emailAddress: email,
        redirectUrl: "/sign-up",
        publicMetadata: { matshwaoSchoolId: schoolId, matshwaoRole: role },
      });
      clerkInvitationId = clerkInvitation.id;
    } catch (error) {
      req.log.warn({ err: error, email }, "Clerk invitation was not created");
      res.status(400).json({
        error: "Clerk could not create this invitation. Check the email and try again.",
      });
      return;
    }

    try {
      const placeholderId = `pending_invite:${randomUUID()}`;
      const created = await db.transaction(async (tx) => {
        const [pendingUser] = await tx
          .insert(usersTable)
          .values({
            clerkUserId: placeholderId,
            email,
            fullName,
            status: "pending",
          })
          .returning();
        if (!pendingUser) throw new Error("Invitation user row was not created.");

        const [result] = await tx
          .insert(invitationsTable)
          .values({
            schoolId,
            invitedByUserId: inviter.id,
            email,
            fullName,
            role,
            clerkInvitationId,
          })
          .returning();
        if (!result) throw new Error("Invitation row was not created.");

        await tx.insert(membershipsTable).values({
          userId: pendingUser.id,
          schoolId,
          role,
          isActive: false,
        });
        await tx.insert(auditLogsTable).values({
          actorUserId: inviter.id,
          schoolId,
          action: "school_member.invited",
          targetType: "school_invitation",
          targetId: result.id,
          targetName: email,
        });
        return result;
      });

      res.status(201).json(
        InviteSchoolMemberResponse.parse({
          id: created.id,
          email: created.email,
          fullName: created.fullName,
          role: created.role,
          schoolId: created.schoolId,
          status: created.status,
          createdAt: created.createdAt.toISOString(),
        }),
      );
    } catch (error) {
      await clerkClient.invitations
        .revokeInvitation(clerkInvitationId)
        .catch((revokeError: unknown) => {
          req.log.error(
            { err: revokeError, clerkInvitationId },
            "Unable to revoke invitation after database error",
          );
        });
      req.log.error({ err: error, schoolId }, "Unable to save school invitation");
      res.status(500).json({ error: "Unable to save the invitation." });
    }
  },
);

async function createPendingMembership(input: {
  inviterId: string;
  schoolId: string;
  userId: string;
  email: string;
  fullName: string;
  role: "super_teacher" | "teacher" | "hod";
  clerkInvitationId: string | null;
}) {
  const created = await db.transaction(async (tx) => {
    const [invitation] = await tx
      .insert(invitationsTable)
      .values({
        schoolId: input.schoolId,
        invitedByUserId: input.inviterId,
        email: input.email,
        fullName: input.fullName,
        role: input.role,
        clerkInvitationId: input.clerkInvitationId,
      })
      .returning();
    if (!invitation) throw new Error("Invitation row was not created.");

    await tx.insert(membershipsTable).values({
      userId: input.userId,
      schoolId: input.schoolId,
      role: input.role,
      isActive: false,
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: input.inviterId,
      schoolId: input.schoolId,
      action: "school_member.invited",
      targetType: "school_invitation",
      targetId: invitation.id,
      targetName: input.email,
    });
    return invitation;
  });

  return {
    id: created.id,
    email: created.email,
    fullName: created.fullName,
    role: created.role,
    schoolId: created.schoolId,
    status: created.status,
    createdAt: created.createdAt.toISOString(),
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

export default router;
