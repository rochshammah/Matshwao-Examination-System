import { Router, type IRouter } from "express";
import authRouter from "./auth";
import dashboardRouter from "./dashboard";
import healthRouter from "./health";
import notificationsRouter from "./notifications";
import schoolsRouter from "./schools";
import usersRouter from "./users";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(dashboardRouter);
router.use(schoolsRouter);
router.use(usersRouter);
router.use(notificationsRouter);

export default router;
