import { getAuthenticatedUser } from "@/lib/auth";
import {
  createUserApprovalHandlers,
  createUserApprovalRepository,
} from "@/lib/admin-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createUserApprovalHandlers({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository: createUserApprovalRepository(),
});

export const GET = handlers.GET;
