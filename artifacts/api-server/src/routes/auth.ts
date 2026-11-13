import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  ClaimInitialAdminResponse,
  GetCurrentUserResponse,
} from "@workspace/api-zod";
import { auditLogsTable, db, usersTable } from "@workspace/db";
import {
  loadCurrentUser,
  requireSameOrigin,
} from "../middlewares/appAuth";
import { serializeCurrentUser } from "../lib/serializers";

const router: IRouter = Router();

router.get(
  "/auth/me",
  requireSameOrigin,
  loadCurrentUser,
  async (req, res): Promise<void> => {
    if (!req.appUser) {
      res.status(401).json({ error: "Sign in to continue." });
      return;
    }
    res.json(
      GetCurrentUserResponse.parse(await serializeCurrentUser(req.appUser)),
    );
  },
);

router.post(
  "/auth/claim-initial-admin",
  requireSameOrigin,
  loadCurrentUser,
  async (req, res): Promise<void> => {
    const user = req.appUser;
    if (!user || !user.emailVerifiedAt) {
      res.status(403).json({ error: "A verified email address is required." });
      return;
    }

    const configuredEmail = process.env.INITIAL_PLATFORM_ADMIN_EMAIL
      ?.trim()
      .toLowerCase();
    if (!configuredEmail || user.email.toLowerCase() !== configuredEmail) {
      res.status(403).json({
        error:
          "This account is not configured as the initial platform administrator.",
      });
      return;
    }

    const [existingAdmin] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.platformRole, "platform_admin"))
      .limit(1);
    if (existingAdmin && existingAdmin.id !== user.id) {
      res.status(403).json({
        error: "The initial platform administrator has already been claimed.",
      });
      return;
    }

    const [updatedUser] = await db
      .update(usersTable)
      .set({ status: "active", platformRole: "platform_admin" })
      .where(
        and(
          eq(usersTable.id, user.id),
          eq(usersTable.email, configuredEmail),
        ),
      )
      .returning();

    if (!updatedUser) {
      res.status(403).json({ error: "Unable to claim administrator access." });
      return;
    }

    await db.insert(auditLogsTable).values({
      actorUserId: updatedUser.id,
      action: "platform_admin.initial_claimed",
      targetType: "user",
      targetId: updatedUser.id,
      targetName: updatedUser.email,
    });

    res.json(
      ClaimInitialAdminResponse.parse(
        await serializeCurrentUser(updatedUser),
      ),
    );
  },
);

export default router;
